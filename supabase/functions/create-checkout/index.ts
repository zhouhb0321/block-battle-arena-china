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
  getPublicAppUrl,
  HttpError,
  jsonResponse,
  requireAuthUser,
} from '../_shared/security.ts';

const PRICE_IDS: Record<string, string> = {
  'basic-monthly': 'price_1T961qF4CYq82E9ikhWvVEsG',
  'basic-yearly': 'price_1T962NF4CYq82E9iJBFEORiH',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { user } = await requireAuthUser(req);
    assertUserEmailVerified(user);

    const { planId } = await req.json();
    const priceId = PRICE_IDS[planId];
    if (!priceId) throw new Error(`Invalid plan: ${planId}`);

    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') || '', {
      apiVersion: '2025-08-27.basil',
    });

    const serviceSupabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { persistSession: false } },
    );

    const customerId = await getStoredStripeCustomerId(serviceSupabase, user.id);
    if (customerId) {
      await assertStripeCustomerOwnedByUser(stripe, customerId, user.id);
    }

    const appUrl = getPublicAppUrl();

    const session = await stripe.checkout.sessions.create({
      client_reference_id: user.id,
      metadata: { user_id: user.id },
      subscription_data: { metadata: { user_id: user.id } },
      customer: customerId ?? undefined,
      customer_email: customerId ? undefined : user.email ?? undefined,
      line_items: [{ price: priceId, quantity: 1 }],
      mode: 'subscription',
      success_url: `${appUrl}/?subscription=success`,
      cancel_url: `${appUrl}/?subscription=cancelled`,
    });

    return jsonResponse({ url: session.url });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    const msg = error instanceof Error ? error.message : String(error);
    return jsonResponse({ error: msg }, 500);
  }
});