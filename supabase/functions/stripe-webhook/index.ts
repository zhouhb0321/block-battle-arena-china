import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

// Stripe webhook: the only writer of subscription state for paid plans.
// Configure in Stripe Dashboard -> Developers -> Webhooks:
//   endpoint: https://<project>.supabase.co/functions/v1/stripe-webhook
//   events:   checkout.session.completed, customer.subscription.created,
//             customer.subscription.updated, customer.subscription.deleted
//   secret:   STRIPE_WEBHOOK_SECRET (SUPABASE edge function secret)
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature",
};

function toIso(ts: number | null | undefined): string | null {
  if (!ts) return null;
  return new Date(ts * 1000).toISOString();
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!stripeKey || !webhookSecret) {
    console.error("[stripe-webhook] missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET");
    return new Response("Server misconfigured", { status: 500, headers: corsHeaders });
  }

  const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return new Response("Missing stripe-signature", { status: 400, headers: corsHeaders });
  }

  // Raw body is required for signature verification.
  const rawBody = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    console.error("[stripe-webhook] invalid signature:", err);
    return new Response("Invalid signature", { status: 400, headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const syncSubscription = async (subscription: Stripe.Subscription, fallbackEmail?: string | null) => {
    const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
    let userId: string | null = null;
    let email: string | null = fallbackEmail || null;

    try {
      const customer = await stripe.customers.retrieve(customerId);
      if (!('deleted' in customer) || !customer.deleted) {
        userId = (customer.metadata?.user_id as string | undefined) || null;
        email = customer.email || email;
      }
    } catch (err) {
      console.warn("[stripe-webhook] customer retrieve failed:", err);
    }

    // Fall back to subscribers row already linked to this Stripe customer id (never by email alone).
    if (!userId) {
      const { data: existing } = await supabase
        .from('subscribers')
        .select('user_id, email')
        .eq('stripe_customer_id', customerId)
        .maybeSingle();
      userId = existing?.user_id || null;
    }

    if (!userId) {
      console.warn("[stripe-webhook] no user id for customer, skipping:", customerId);
      return;
    }

    // The email stored on subscribers must match auth.users (DB constraint), so
    // prefer the authoritative auth record over the Stripe customer email.
    const { data: authUser } = await supabase.auth.admin.getUserById(userId);
    const authEmail = authUser?.user?.email;
    const finalEmail = authEmail || email;
    if (!finalEmail) {
      console.warn('[stripe-webhook] no email for user, skipping:', userId);
      return;
    }

    const activeStatuses = ['active', 'trialing', 'past_due'];
    const subscribed = activeStatuses.includes(subscription.status) && subscription.items.data.length > 0;
    const price = subscription.items.data[0]?.price;
    const productId = typeof price?.product === 'string' ? price.product : price?.product?.id;
    // Map known product ids to tiers; fall back to basic.
    const PRODUCT_TIERS: Record<string, string> = {
      "prod_U7Khy2dWGT2wzQ": "basic",
      "prod_U7KhzaJWFtQZuI": "basic",
    };
    const subscriptionTier = (productId ? PRODUCT_TIERS[productId] : null) || (subscribed ? 'basic' : null);
    const payload = {
      user_id: userId,
      email: finalEmail,
      subscribed,
      subscription_tier: subscriptionTier,
      subscription_end: toIso(subscription.current_period_end),
      stripe_customer_id: customerId,
      updated_at: new Date().toISOString(),
    };

    // subscribers has no unique constraint on user_id; update if it exists,
    // otherwise insert (email is unique).
    const { data: existing } = await supabase
      .from('subscribers')
      .select('id')
      .or(`user_id.eq.${userId},email.eq.${finalEmail}`)
      .limit(1)
      .maybeSingle();
    if (existing) {
      const { error } = await supabase.from('subscribers').update(payload).eq('id', existing.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from('subscribers').insert(payload);
      if (error) throw error;
    }
  };

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.mode === 'subscription' && session.subscription && session.customer) {
          const subscription = await stripe.subscriptions.retrieve(
            typeof session.subscription === 'string' ? session.subscription : session.subscription.id,
          );
          await syncSubscription(subscription, session.customer_details?.email);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        await syncSubscription(subscription);
        break;
      }
      default:
        console.log("[stripe-webhook] ignored event:", event.type);
        break;
    }
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error("[stripe-webhook] handler error:", err);
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
