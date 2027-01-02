import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@18.5.0';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.57.2';
import { deriveFriendLimit, generateOrderNo } from '../_shared/billing.ts';

// Stripe webhook: authoritative writer for Stripe subscription state & payment ledger.
// Configure in Stripe Dashboard -> Developers -> Webhooks:
//   endpoint: https://<project>.supabase.co/functions/v1/stripe-webhook
//   events:   checkout.session.completed, customer.subscription.created,
//             customer.subscription.updated, customer.subscription.deleted,
//             invoice.paid, invoice.payment_failed, charge.refunded
//   secret:   STRIPE_WEBHOOK_SECRET (Supabase Edge Function secret)
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, stripe-signature',
};

const ACTIVE_STATUSES = new Set(['active', 'trialing', 'past_due']);

function toIso(ts: number | null | undefined): string | null {
  if (!ts) return null;
  return new Date(ts * 1000).toISOString();
}

function mapStripeStatus(status: string | undefined): string {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'canceled':
      return 'canceled';
    case 'incomplete_expired':
    case 'unpaid':
      return 'expired';
    default:
      return 'inactive';
  }
}

async function resolveUserForCustomer(
  supabase: SupabaseClient,
  stripe: Stripe,
  customerId: string | null,
  hintUserId?: string | null,
  fallbackEmail?: string | null,
): Promise<{ userId: string | null; email: string | null }> {
  let userId = hintUserId || null;
  let email = fallbackEmail || null;

  if (customerId) {
    try {
      const customer = await stripe.customers.retrieve(customerId);
      if (!('deleted' in customer) || !customer.deleted) {
        userId = userId || (customer.metadata?.user_id as string | undefined) || null;
        email = customer.email || email;
      }
    } catch (err) {
      console.warn('[stripe-webhook] customer retrieve failed:', err);
    }
  }

  if (!userId && customerId) {
    const { data: existing } = await supabase
      .from('subscribers')
      .select('user_id, email')
      .eq('stripe_customer_id', customerId)
      .maybeSingle();
    userId = existing?.user_id || null;
    email = existing?.email || email;
  }

  if (!userId) {
    return { userId: null, email };
  }

  // Authoritative email from auth.users (DB constraint expects matching email).
  const { data: authUser } = await supabase.auth.admin.getUserById(userId);
  const authEmail = authUser?.user?.email || email;
  return { userId, email: authEmail };
}

async function resolvePlanFromStripePrice(
  supabase: SupabaseClient,
  priceId: string | null,
  productId: string | null,
  fallbackPlanCode?: string | null,
): Promise<{ code: string | null; tier: string; entitlements: unknown }> {
  if (priceId) {
    const { data } = await supabase
      .from('membership_plans')
      .select('code, tier, entitlements')
      .eq('stripe_price_id', priceId)
      .maybeSingle();
    if (data) return data;
  }
  if (productId) {
    const { data } = await supabase
      .from('membership_plans')
      .select('code, tier, entitlements')
      .eq('stripe_product_id', productId)
      .limit(1)
      .maybeSingle();
    if (data) return data;
  }
  if (fallbackPlanCode) {
    const { data } = await supabase
      .from('membership_plans')
      .select('code, tier, entitlements')
      .eq('code', fallbackPlanCode)
      .maybeSingle();
    if (data) return data;
  }
  return { code: fallbackPlanCode ?? null, tier: 'basic', entitlements: {} };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!stripeKey || !webhookSecret) {
    console.error('[stripe-webhook] missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET');
    return new Response('Server misconfigured', { status: 500, headers: corsHeaders });
  }

  const stripe = new Stripe(stripeKey, { apiVersion: '2025-08-27.basil' });
  const signature = req.headers.get('stripe-signature');
  if (!signature) {
    return new Response('Missing stripe-signature', { status: 400, headers: corsHeaders });
  }

  const rawBody = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    console.error('[stripe-webhook] invalid signature:', err);
    return new Response('Invalid signature', { status: 400, headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  );

  const eventCreatedIso = toIso(event.created) ?? new Date().toISOString();

  // 1. Idempotency check via stripe_webhook_events.
  const { data: alreadyProcessed } = await supabase
    .from('stripe_webhook_events')
    .select('event_id, status')
    .eq('event_id', event.id)
    .maybeSingle();

  if (alreadyProcessed && alreadyProcessed.status !== 'failed') {
    return new Response(JSON.stringify({ received: true, duplicate: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const recordWebhookEvent = async (
    status: 'processed' | 'ignored' | 'failed',
    summary: Record<string, unknown>,
  ) => {
    await supabase.from('stripe_webhook_events').upsert(
      {
        event_id: event.id,
        event_type: event.type,
        event_created_at: eventCreatedIso,
        processed_at: new Date().toISOString(),
        status,
        payload_summary: summary,
      },
      { onConflict: 'event_id' },
    );
  };

  const syncSubscription = async (
    subscription: Stripe.Subscription,
    opts?: { hintUserId?: string | null; fallbackEmail?: string | null; hintPlanCode?: string | null },
  ): Promise<{ ignored?: string; userId?: string | null }> => {
    // Out-of-order guard: ignore stale subscription events older than a processed event for the same subscription.
    const { data: newerEvents } = await supabase
      .from('stripe_webhook_events')
      .select('event_id, event_created_at')
      .like('event_type', 'customer.subscription.%')
      .eq('status', 'processed')
      .contains('payload_summary', { subscription_id: subscription.id })
      .gt('event_created_at', eventCreatedIso)
      .limit(1);

    if (newerEvents && newerEvents.length > 0) {
      return { ignored: 'stale_subscription_event' };
    }

    const customerId =
      typeof subscription.customer === 'string'
        ? subscription.customer
        : subscription.customer.id;
    const hintUserId =
      opts?.hintUserId || (subscription.metadata?.user_id as string | undefined) || null;
    const { userId, email } = await resolveUserForCustomer(
      supabase,
      stripe,
      customerId,
      hintUserId,
      opts?.fallbackEmail,
    );

    if (!userId || !email) {
      console.warn('[stripe-webhook] unable to resolve user/email for customer:', customerId);
      return { ignored: 'unresolved_user' };
    }

    const { data: existingSub } = await supabase
      .from('subscribers')
      .select('id, source, stripe_subscription_id')
      .eq('user_id', userId)
      .maybeSingle();

    const mappedStatus = mapStripeStatus(subscription.status);
    const subscribed =
      ACTIVE_STATUSES.has(mappedStatus) && subscription.items.data.length > 0;

    // Never let a canceled Stripe event clobber an active manual/voucher grant.
    if (
      !subscribed &&
      existingSub &&
      existingSub.source !== 'stripe' &&
      existingSub.stripe_subscription_id !== subscription.id
    ) {
      return { ignored: 'preserved_manual_membership', userId };
    }

    const price = subscription.items.data[0]?.price;
    const priceId = price?.id ?? null;
    const productId =
      typeof price?.product === 'string' ? price.product : price?.product?.id ?? null;
    const hintPlanCode =
      opts?.hintPlanCode || (subscription.metadata?.plan_code as string | undefined) || null;

    const plan = await resolvePlanFromStripePrice(supabase, priceId, productId, hintPlanCode);
    const friendLimit = subscribed
      ? deriveFriendLimit(plan.entitlements, plan.tier)
      : 50;

    const { error } = await supabase.from('subscribers').upsert(
      {
        user_id: userId,
        email,
        subscribed,
        status: mappedStatus,
        plan_code: plan.code,
        source: 'stripe',
        subscription_tier: subscribed ? plan.tier : null,
        stripe_customer_id: customerId,
        stripe_subscription_id: subscription.id,
        current_period_start: toIso(subscription.current_period_start),
        subscription_end: toIso(subscription.current_period_end),
        cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
        friend_limit: friendLimit,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );
    if (error) throw error;

    return { userId };
  };

  try {
    let summary: Record<string, unknown> = {};
    let eventStatus: 'processed' | 'ignored' = 'processed';

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const hintUserId =
          (session.metadata?.user_id as string | undefined) ||
          session.client_reference_id ||
          null;
        const hintPlanCode = (session.metadata?.plan_code as string | undefined) || null;
        if (session.mode === 'subscription' && session.subscription && session.customer) {
          const subId =
            typeof session.subscription === 'string'
              ? session.subscription
              : session.subscription.id;
          const subscription = await stripe.subscriptions.retrieve(subId);
          const result = await syncSubscription(subscription, {
            hintUserId,
            fallbackEmail: session.customer_details?.email,
            hintPlanCode,
          });
          summary = {
            session_id: session.id,
            subscription_id: subId,
            user_id: result.userId ?? hintUserId,
            ignored: result.ignored ?? null,
          };
          if (result.ignored) eventStatus = 'ignored';
        } else {
          eventStatus = 'ignored';
          summary = { session_id: session.id, mode: session.mode };
        }
        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const result = await syncSubscription(subscription);
        summary = {
          subscription_id: subscription.id,
          stripe_status: subscription.status,
          user_id: result.userId ?? null,
          ignored: result.ignored ?? null,
        };
        if (result.ignored) eventStatus = 'ignored';
        break;
      }

      case 'invoice.paid': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId =
          typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id ?? null;
        const subId =
          typeof invoice.subscription === 'string'
            ? invoice.subscription
            : invoice.subscription?.id ?? null;

        let subscription: Stripe.Subscription | null = null;
        if (subId) {
          try {
            subscription = await stripe.subscriptions.retrieve(subId);
          } catch (err) {
            console.warn('[stripe-webhook] retrieve subscription for invoice failed:', err);
          }
        }

        const hintUserId =
          (subscription?.metadata?.user_id as string | undefined) || null;
        const { userId } = await resolveUserForCustomer(
          supabase,
          stripe,
          customerId,
          hintUserId,
          invoice.customer_email,
        );

        const line = invoice.lines?.data?.[0];
        const priceId = line?.price?.id ?? null;
        const productId =
          typeof line?.price?.product === 'string'
            ? line.price.product
            : line?.price?.product?.id ?? null;
        const plan = await resolvePlanFromStripePrice(
          supabase,
          priceId,
          productId,
          (subscription?.metadata?.plan_code as string | undefined) ?? null,
        );

        const chargeId =
          typeof invoice.charge === 'string' ? invoice.charge : invoice.charge?.id ?? null;
        const paymentIntentId =
          typeof invoice.payment_intent === 'string'
            ? invoice.payment_intent
            : invoice.payment_intent?.id ?? null;
        const periodStart = toIso(line?.period?.start ?? subscription?.current_period_start);
        const periodEnd = toIso(line?.period?.end ?? subscription?.current_period_end);
        const paidAt = toIso(invoice.status_transitions?.paid_at) ?? eventCreatedIso;
        const currency = (invoice.currency || 'usd').toUpperCase();

        const { data: existingOrder } = await supabase
          .from('billing_orders')
          .select('id')
          .eq('channel', 'stripe')
          .eq('external_ref', invoice.id)
          .maybeSingle();

        const orderPayload = {
          user_id: userId,
          plan_code: plan.code,
          channel: 'stripe',
          amount_cents: Math.max(0, Number(invoice.amount_paid ?? 0)),
          currency,
          status: 'paid',
          external_ref: invoice.id,
          period_start: periodStart,
          period_end: periodEnd,
          paid_at: paidAt,
          metadata: {
            stripe_invoice_id: invoice.id,
            stripe_subscription_id: subId,
            stripe_customer_id: customerId,
            stripe_charge_id: chargeId,
            stripe_payment_intent_id: paymentIntentId,
            billing_reason: invoice.billing_reason ?? null,
          },
        };

        if (existingOrder) {
          const { error: updErr } = await supabase
            .from('billing_orders')
            .update(orderPayload)
            .eq('id', existingOrder.id);
          if (updErr) throw updErr;
        } else {
          const { error: insErr } = await supabase.from('billing_orders').insert({
            order_no: generateOrderNo('STR'),
            ...orderPayload,
          });
          if (insErr) throw insErr;
        }

        if (subscription) {
          await syncSubscription(subscription, {
            hintUserId: userId,
            fallbackEmail: invoice.customer_email,
            hintPlanCode: plan.code,
          });
        }

        summary = {
          invoice_id: invoice.id,
          subscription_id: subId,
          user_id: userId,
          amount_paid: invoice.amount_paid ?? 0,
          currency,
        };
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId =
          typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id ?? null;
        const subId =
          typeof invoice.subscription === 'string'
            ? invoice.subscription
            : invoice.subscription?.id ?? null;

        const { userId } = await resolveUserForCustomer(
          supabase,
          stripe,
          customerId,
          null,
          invoice.customer_email,
        );

        if (userId) {
          await supabase
            .from('subscribers')
            .update({ status: 'past_due', updated_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('source', 'stripe');
        }

        if (invoice.id) {
          const { data: existingOrder } = await supabase
            .from('billing_orders')
            .select('id, status')
            .eq('channel', 'stripe')
            .eq('external_ref', invoice.id)
            .maybeSingle();

          const currency = (invoice.currency || 'usd').toUpperCase();
          if (!existingOrder) {
            await supabase.from('billing_orders').insert({
              order_no: generateOrderNo('STR'),
              user_id: userId,
              channel: 'stripe',
              amount_cents: Math.max(0, Number(invoice.amount_due ?? 0)),
              currency,
              status: 'failed',
              external_ref: invoice.id,
              metadata: {
                stripe_invoice_id: invoice.id,
                stripe_subscription_id: subId,
                stripe_customer_id: customerId,
              },
            });
          } else if (existingOrder.status === 'pending') {
            await supabase
              .from('billing_orders')
              .update({ status: 'failed' })
              .eq('id', existingOrder.id);
          }
        }

        summary = { invoice_id: invoice.id, subscription_id: subId, user_id: userId };
        break;
      }

      case 'charge.refunded': {
        const charge = event.data.object as Stripe.Charge;
        const invoiceId =
          typeof charge.invoice === 'string' ? charge.invoice : charge.invoice?.id ?? null;
        const paymentIntentId =
          typeof charge.payment_intent === 'string'
            ? charge.payment_intent
            : charge.payment_intent?.id ?? null;

        let targetOrderId: string | null = null;
        if (invoiceId) {
          const { data } = await supabase
            .from('billing_orders')
            .select('id')
            .eq('channel', 'stripe')
            .eq('external_ref', invoiceId)
            .maybeSingle();
          targetOrderId = data?.id ?? null;
        }
        if (!targetOrderId && charge.id) {
          const { data } = await supabase
            .from('billing_orders')
            .select('id')
            .eq('channel', 'stripe')
            .contains('metadata', { stripe_charge_id: charge.id })
            .maybeSingle();
          targetOrderId = data?.id ?? null;
        }
        if (!targetOrderId && paymentIntentId) {
          const { data } = await supabase
            .from('billing_orders')
            .select('id')
            .eq('channel', 'stripe')
            .contains('metadata', { stripe_payment_intent_id: paymentIntentId })
            .maybeSingle();
          targetOrderId = data?.id ?? null;
        }

        if (targetOrderId) {
          const { data: currentOrder } = await supabase
            .from('billing_orders')
            .select('metadata')
            .eq('id', targetOrderId)
            .maybeSingle();

          const mergedMeta = {
            ...(currentOrder?.metadata && typeof currentOrder.metadata === 'object'
              ? currentOrder.metadata
              : {}),
            stripe_charge_id: charge.id,
            amount_refunded_cents: charge.amount_refunded ?? 0,
            refunded_at_event: event.id,
          };

          const { error: refundErr } = await supabase
            .from('billing_orders')
            .update({
              status: 'refunded',
              refunded_at: new Date().toISOString(),
              metadata: mergedMeta,
            })
            .eq('id', targetOrderId);
          if (refundErr) throw refundErr;
        }

        summary = {
          charge_id: charge.id,
          invoice_id: invoiceId,
          order_id: targetOrderId,
          amount_refunded: charge.amount_refunded ?? 0,
        };
        break;
      }

      default:
        eventStatus = 'ignored';
        summary = { ignored_type: event.type };
        break;
    }

    await recordWebhookEvent(eventStatus, summary);

    return new Response(JSON.stringify({ received: true, status: eventStatus }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('[stripe-webhook] handler error:', err);
    await recordWebhookEvent('failed', {
      error: err instanceof Error ? err.message : String(err),
    }).catch(() => {});
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
