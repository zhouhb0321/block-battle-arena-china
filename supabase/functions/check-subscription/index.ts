import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@18.5.0';
import { createClient } from 'npm:@supabase/supabase-js@2.57.2';
import {
  assertStripeCustomerOwnedByUser,
  assertUserEmailVerified,
  deriveFriendLimit,
  getStoredStripeCustomerId,
} from '../_shared/billing.ts';
import {
  assertUserNotBanned,
  corsHeaders,
  HttpError,
  jsonResponse,
  requireAuthUser,
} from '../_shared/security.ts';

const ACTIVE_SUB_STATUSES = new Set(['active', 'trialing', 'past_due']);

function isEffectiveRowActive(row: {
  subscribed?: boolean | null;
  status?: string | null;
  subscription_end?: string | null;
} | null | undefined): boolean {
  if (!row?.subscribed) return false;
  if (!ACTIVE_SUB_STATUSES.has(String(row.status || 'active'))) return false;
  if (!row.subscription_end) return true;
  return new Date(row.subscription_end).getTime() > Date.now();
}

function toIso(ts: number | null | undefined): string | null {
  if (!ts) return null;
  return new Date(ts * 1000).toISOString();
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } },
  );

  try {
    const { user } = await requireAuthUser(req);
    assertUserEmailVerified(user);
    await assertUserNotBanned(supabaseClient, user.id);

    const { data: existingRow } = await supabaseClient
      .from('subscribers')
      .select(
        'id, user_id, email, subscribed, status, plan_code, source, subscription_tier, subscription_end, current_period_start, cancel_at_period_end, stripe_customer_id, stripe_subscription_id',
      )
      .eq('user_id', user.id)
      .maybeSingle();

    const customerId =
      existingRow?.stripe_customer_id ||
      (await getStoredStripeCustomerId(supabaseClient, user.id));

    if (!customerId) {
      const effectiveActive = isEffectiveRowActive(existingRow);
      return jsonResponse({
        subscribed: effectiveActive,
        status: effectiveActive ? existingRow?.status ?? 'active' : existingRow?.status ?? 'inactive',
        plan_code: existingRow?.plan_code ?? null,
        source: existingRow?.source ?? null,
        subscription_tier: effectiveActive ? existingRow?.subscription_tier ?? 'basic' : null,
        subscription_end: existingRow?.subscription_end ?? null,
        cancel_at_period_end: Boolean(existingRow?.cancel_at_period_end),
        product_id: null,
      });
    }

    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
    if (!stripeKey) {
      // Fallback to DB truth if Stripe key is unavailable in non-Stripe env.
      const effectiveActive = isEffectiveRowActive(existingRow);
      return jsonResponse({
        subscribed: effectiveActive,
        status: existingRow?.status ?? 'inactive',
        plan_code: existingRow?.plan_code ?? null,
        source: existingRow?.source ?? null,
        subscription_tier: effectiveActive ? existingRow?.subscription_tier ?? 'basic' : null,
        subscription_end: existingRow?.subscription_end ?? null,
        cancel_at_period_end: Boolean(existingRow?.cancel_at_period_end),
        product_id: null,
      });
    }

    const stripe = new Stripe(stripeKey, { apiVersion: '2025-08-27.basil' });
    await assertStripeCustomerOwnedByUser(stripe, customerId, user.id);

    const subscriptions = await stripe.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 10,
    });

    const activeSub =
      subscriptions.data.find((s) => s.status === 'active') ??
      subscriptions.data.find((s) => s.status === 'trialing') ??
      subscriptions.data.find((s) => s.status === 'past_due') ??
      null;

    if (activeSub && activeSub.items.data.length > 0) {
      const price = activeSub.items.data[0].price;
      const priceId = price?.id ?? null;
      const productId =
        typeof price?.product === 'string' ? price.product : price?.product?.id ?? null;

      let matchedPlan: {
        code: string;
        tier: string;
        entitlements: unknown;
      } | null = null;

      if (priceId) {
        const { data } = await supabaseClient
          .from('membership_plans')
          .select('code, tier, entitlements')
          .eq('stripe_price_id', priceId)
          .maybeSingle();
        matchedPlan = data;
      }
      if (!matchedPlan && productId) {
        const { data } = await supabaseClient
          .from('membership_plans')
          .select('code, tier, entitlements')
          .eq('stripe_product_id', productId)
          .limit(1)
          .maybeSingle();
        matchedPlan = data;
      }

      const planCode =
        matchedPlan?.code ??
        (typeof activeSub.metadata?.plan_code === 'string' ? activeSub.metadata.plan_code : null);
      const subscriptionTier = matchedPlan?.tier ?? 'basic';
      const periodStart = toIso(activeSub.current_period_start);
      const periodEnd = toIso(activeSub.current_period_end);
      const friendLimit = deriveFriendLimit(matchedPlan?.entitlements, subscriptionTier);

      await supabaseClient.from('subscribers').upsert(
        {
          user_id: user.id,
          email: user.email,
          subscribed: true,
          status: activeSub.status,
          plan_code: planCode,
          source: 'stripe',
          subscription_tier: subscriptionTier,
          stripe_customer_id: customerId,
          stripe_subscription_id: activeSub.id,
          current_period_start: periodStart,
          subscription_end: periodEnd,
          cancel_at_period_end: Boolean(activeSub.cancel_at_period_end),
          friend_limit: friendLimit,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );

      return jsonResponse({
        subscribed: true,
        status: activeSub.status,
        plan_code: planCode,
        source: 'stripe',
        subscription_tier: subscriptionTier,
        subscription_end: periodEnd,
        cancel_at_period_end: Boolean(activeSub.cancel_at_period_end),
        product_id: productId,
      });
    }

    // No active Stripe subscription: ONLY downgrade when the current subscriber record
    // originates from Stripe so manual / voucher grants are never clobbered.
    if (existingRow && existingRow.source !== 'stripe') {
      const effectiveActive = isEffectiveRowActive(existingRow);
      return jsonResponse({
        subscribed: effectiveActive,
        status: effectiveActive ? existingRow.status : 'expired',
        plan_code: existingRow.plan_code ?? null,
        source: existingRow.source,
        subscription_tier: effectiveActive ? existingRow.subscription_tier : null,
        subscription_end: existingRow.subscription_end ?? null,
        cancel_at_period_end: Boolean(existingRow.cancel_at_period_end),
        product_id: null,
      });
    }

    const latestSub = subscriptions.data[0] ?? null;
    const nextStatus = latestSub?.status === 'canceled' ? 'canceled' : 'expired';
    if (existingRow && existingRow.source === 'stripe') {
      await supabaseClient
        .from('subscribers')
        .update({
          subscribed: false,
          status: nextStatus,
          cancel_at_period_end: false,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingRow.id);
    }

    return jsonResponse({
      subscribed: false,
      status: nextStatus,
      plan_code: existingRow?.plan_code ?? null,
      source: 'stripe',
      subscription_tier: null,
      subscription_end: existingRow?.subscription_end ?? null,
      cancel_at_period_end: false,
      product_id: null,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[CHECK-SUBSCRIPTION] ERROR:', msg);
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    return jsonResponse({ error: msg }, 500);
  }
});
