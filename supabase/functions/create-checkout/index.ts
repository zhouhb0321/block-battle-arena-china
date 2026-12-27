import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import {
  corsHeaders,
  getPublicAppUrl,
  HttpError,
  jsonResponse,
} from '../_shared/security.ts';

const PRICE_IDS: Record<string, string> = {
  "basic-monthly": "price_1T961qF4CYq82E9ikhWvVEsG",
  "basic-yearly": "price_1T962NF4CYq82E9iJBFEORiH",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? ""
  );

  try {
    const authHeader = req.headers.get("Authorization")!;
    const token = authHeader.replace("Bearer ", "");
    const { data } = await supabaseClient.auth.getUser(token);
    const user = data.user;
    if (!user?.email) throw new Error("User not authenticated or email not available");

    const { planId } = await req.json();
    const priceId = PRICE_IDS[planId];
    if (!priceId) throw new Error(`Invalid plan: ${planId}`);

    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "", {
      apiVersion: "2025-08-27.basil",
    });

    const customers = await stripe.customers.list({ email: user.email, limit: 1 });
    let customerId: string | undefined;
    if (customers.data.length > 0) {
      customerId = customers.data[0].id;
    }

    if (customerId) {
      await stripe.customers.update(customerId, { metadata: { user_id: user.id } });
    }

    const appUrl = getPublicAppUrl();

    const session = await stripe.checkout.sessions.create({
      client_reference_id: user.id,
      metadata: { user_id: user.id },
      subscription_data: { metadata: { user_id: user.id } },
      customer: customerId,
      customer_email: customerId ? undefined : user.email,
      line_items: [{ price: priceId, quantity: 1 }],
      mode: "subscription",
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
