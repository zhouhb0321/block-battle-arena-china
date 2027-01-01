import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@18.5.0';
import { createClient } from 'npm:@supabase/supabase-js@2.57.2';
import {
  assertStripeCustomerOwnedByUser,
  assertUserEmailVerified,
  getStoredStripeCustomerId,
} from '../_shared/billing.ts';
import {
  corsHeaders,
  HttpError,
  jsonResponse,
  requireAuthUser,
} from '../_shared/security.ts';

const PRODUCT_TIERS: Record<string, string> = {
  prod_U7Khy2dWGT2wzQ: 'basic',
  prod_U7KhzaJWFtQZuI: 'basic',
};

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
    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
    if (!stripeKey) throw new Error('STRIPE_SECRET_KEY is not set');

    const { user } = await requireAuthUser(req);
    assertUserEmailVerified(user);

    const customerId = await getStoredStripeCustomerId(supabaseClient, user.id);
    if (!customerId) {
      const { data: row } = await supabaseClient
        .from('subscribers')
        .select('subscribed, subscription_tier, subscription_end')
        .eq('user_id', user.id)
        .maybeSingle();

      return jsonResponse({
        subscribed: Boolean(row?.subscribed),
        subscription_tier: row?.subscription_tier ?? null,
        subscription_end: row?.subscription_end ?? null,
        product_id: null,
      });
    }

    const stripe = new Stripe(stripeKey, { apiVersion: '2025-08-27.basil' });
    await assertStripeCustomerOwnedByUser(stripe, customerId, user.id);

    const subscriptions = await stripe.subscriptions.list({
      customer: customerId,
      status: 'active',
      limit: 1,
    });

    const hasActiveSub = subscriptions.data.length > 0;
    let productId: string | null = null;
    let subscriptionTier: string | null = null;
    let subscriptionEnd: string | null = null;

    if (hasActiveSub) {
      const subscription = subscriptions.data[0];
      subscriptionEnd = new Date(subscription.current_period_end * 1000).toISOString();
      productId = subscription.items.data[0].price.product as string;
      subscriptionTier = PRODUCT_TIERS[productId] || 'basic';

      await supabaseClient.from('subscribers').upsert(
        {
          user_id: user.id,
          email: user.email,
          subscribed: true,
          subscription_tier: subscriptionTier,
          subscription_end: subscriptionEnd,
          stripe_customer_id: customerId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );
    }

    return jsonResponse({
      subscribed: hasActiveSub,
      subscription_tier: subscriptionTier,
      subscription_end: subscriptionEnd,
      product_id: productId,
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