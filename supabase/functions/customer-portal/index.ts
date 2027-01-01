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

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
    if (!stripeKey) throw new Error('STRIPE_SECRET_KEY is not set');

    const { user } = await requireAuthUser(req);
    assertUserEmailVerified(user);

    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { persistSession: false } },
    );

    const customerId = await getStoredStripeCustomerId(supabaseClient, user.id);
    if (!customerId) {
      throw new HttpError('No billing account linked to this user', 404);
    }

    const stripe = new Stripe(stripeKey, { apiVersion: '2025-08-27.basil' });
    await assertStripeCustomerOwnedByUser(stripe, customerId, user.id);

    const appUrl = getPublicAppUrl();
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${appUrl}/`,
    });

    return jsonResponse({ url: portalSession.url });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[CUSTOMER-PORTAL] ERROR:', msg);
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    return jsonResponse({ error: msg }, 500);
  }
});