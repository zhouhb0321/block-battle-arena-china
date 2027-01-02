import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import Stripe from 'https://esm.sh/stripe@18.5.0';
import { createClient } from 'npm:@supabase/supabase-js@2.57.2';
import {
  assertStripeCustomerOwnedByUser,
  assertUserEmailVerified,
  getStoredStripeCustomerId,
} from '../_shared/billing.ts';
import {
  assertUserNotBanned,
  corsHeaders,
  getPublicAppUrl,
  HttpError,
  jsonResponse,
  readJsonBodyLimited,
  requireAuthUser,
} from '../_shared/security.ts';

const ACTIVE_SUB_STATUSES = new Set(['active', 'trialing', 'past_due']);

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { user } = await requireAuthUser(req);
    assertUserEmailVerified(user);

    const serviceSupabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { persistSession: false } },
    );

    await assertUserNotBanned(serviceSupabase, user.id);

    const body = (await readJsonBodyLimited(req, 64_000)) as Record<string, unknown>;
    const planCode =
      typeof body.planCode === 'string' && body.planCode.trim()
        ? body.planCode.trim()
        : typeof body.planId === 'string' && body.planId.trim()
          ? body.planId.trim()
          : '';

    if (!planCode) {
      throw new HttpError('请选择有效的会员套餐', 400);
    }

    const { data: plan, error: planError } = await serviceSupabase
      .from('membership_plans')
      .select('code, name, tier, stripe_price_id, trial_days, is_active')
      .eq('code', planCode)
      .eq('is_active', true)
      .maybeSingle();

    if (planError || !plan) {
      throw new HttpError(`套餐不存在或已下架: ${planCode}`, 404);
    }

    if (!plan.stripe_price_id) {
      throw new HttpError('该套餐暂未配置在线支付，请联系管理员通过线下渠道办理', 400);
    }

    // Prevent duplicate subscriptions if user already holds an active membership in DB.
    const { data: existingSub } = await serviceSupabase
      .from('subscribers')
      .select('subscribed, status, subscription_end, stripe_customer_id, plan_code')
      .eq('user_id', user.id)
      .maybeSingle();

    if (
      existingSub?.subscribed &&
      ACTIVE_SUB_STATUSES.has(String(existingSub.status || 'active')) &&
      (!existingSub.subscription_end ||
        new Date(existingSub.subscription_end).getTime() > Date.now())
    ) {
      return jsonResponse(
        {
          error: '您已拥有有效会员订阅，请通过账单管理入口变更或续费套餐',
          code: 'already_subscribed',
          canOpenPortal: Boolean(existingSub.stripe_customer_id),
        },
        409,
      );
    }

    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY') || '';
    if (!stripeKey) {
      throw new HttpError('STRIPE_SECRET_KEY is not configured', 500);
    }

    const stripe = new Stripe(stripeKey, {
      apiVersion: '2025-08-27.basil',
    });

    const customerId = await getStoredStripeCustomerId(serviceSupabase, user.id);
    if (customerId) {
      await assertStripeCustomerOwnedByUser(stripe, customerId, user.id);

      const stripeSubs = await stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 10,
      });
      const activeStripeSub = stripeSubs.data.find((s) =>
        ACTIVE_SUB_STATUSES.has(s.status),
      );
      if (activeStripeSub) {
        return jsonResponse(
          {
            error: '检测到您的 Stripe 账号已有进行中的订阅，请直接前往账单管理门户调整套餐',
            code: 'already_subscribed',
            canOpenPortal: true,
          },
          409,
        );
      }
    }

    const appUrl = getPublicAppUrl();
    const trialDays = Number(plan.trial_days) || 0;

    const subscriptionData: Stripe.Checkout.SessionCreateParams.SubscriptionData = {
      metadata: {
        user_id: user.id,
        plan_code: plan.code,
      },
      ...(trialDays > 0 ? { trial_period_days: trialDays } : {}),
    };

    const session = await stripe.checkout.sessions.create({
      client_reference_id: user.id,
      metadata: {
        user_id: user.id,
        plan_code: plan.code,
      },
      subscription_data: subscriptionData,
      customer: customerId ?? undefined,
      customer_email: customerId ? undefined : user.email ?? undefined,
      line_items: [{ price: plan.stripe_price_id, quantity: 1 }],
      mode: 'subscription',
      success_url: `${appUrl}/?subscription=success`,
      cancel_url: `${appUrl}/?subscription=cancelled`,
    });

    return jsonResponse({ url: session.url, planCode: plan.code });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    const msg = error instanceof Error ? error.message : String(error);
    return jsonResponse({ error: msg }, 500);
  }
});
