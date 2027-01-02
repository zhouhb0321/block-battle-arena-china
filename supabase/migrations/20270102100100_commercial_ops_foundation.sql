-- Phase 1b: Commercial operations foundation schema, constraints, RLS, triggers, and RPCs.
-- Idempotent migration safe to apply on top of the existing migration history.

-- ============================================================================
-- 1. user_profiles: account status / ban fields & strict non-privileged UPDATE
-- ============================================================================

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ban_reason TEXT,
  ADD COLUMN IF NOT EXISTS banned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_profiles_account_status_check'
      AND conrelid = 'public.user_profiles'::regclass
  ) THEN
    ALTER TABLE public.user_profiles
      ADD CONSTRAINT user_profiles_account_status_check
      CHECK (account_status IN ('active', 'suspended', 'banned'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_profiles_account_status
  ON public.user_profiles(account_status);

CREATE OR REPLACE FUNCTION public.is_user_banned(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN _user_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.user_profiles up
      WHERE up.id = _user_id
        AND up.account_status IN ('banned', 'suspended')
        AND (up.banned_until IS NULL OR up.banned_until > now())
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_user_banned(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_user_banned(uuid) TO authenticated, service_role;

-- Harden client self-insert and self-update policies on user_profiles so clients
-- cannot tamper with ban status, membership tier, user_type, rank, rating, or friend_limit.
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.user_profiles;
CREATE POLICY "Users can insert their own profile"
  ON public.user_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND COALESCE(account_status, 'active') = 'active'
    AND banned_until IS NULL
    AND ban_reason IS NULL
    AND banned_by IS NULL
    AND COALESCE(subscription_tier, 'free') = 'free'
    AND COALESCE(user_type, 'regular') = 'regular'
  );

DROP POLICY IF EXISTS "Users can update their own profile" ON public.user_profiles;
DROP POLICY IF EXISTS "Users can update own non-privileged fields" ON public.user_profiles;
CREATE POLICY "Users can update own non-privileged fields"
  ON public.user_profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id AND NOT public.is_user_banned(auth.uid()))
  WITH CHECK (
    auth.uid() = id
    AND subscription_tier IS NOT DISTINCT FROM (SELECT up.subscription_tier FROM public.user_profiles up WHERE up.id = auth.uid())
    AND user_type IS NOT DISTINCT FROM (SELECT up.user_type FROM public.user_profiles up WHERE up.id = auth.uid())
    AND rank IS NOT DISTINCT FROM (SELECT up.rank FROM public.user_profiles up WHERE up.id = auth.uid())
    AND rating IS NOT DISTINCT FROM (SELECT up.rating FROM public.user_profiles up WHERE up.id = auth.uid())
    AND friend_limit IS NOT DISTINCT FROM (SELECT up.friend_limit FROM public.user_profiles up WHERE up.id = auth.uid())
    AND account_status IS NOT DISTINCT FROM (SELECT up.account_status FROM public.user_profiles up WHERE up.id = auth.uid())
    AND banned_until IS NOT DISTINCT FROM (SELECT up.banned_until FROM public.user_profiles up WHERE up.id = auth.uid())
    AND ban_reason IS NOT DISTINCT FROM (SELECT up.ban_reason FROM public.user_profiles up WHERE up.id = auth.uid())
    AND banned_by IS NOT DISTINCT FROM (SELECT up.banned_by FROM public.user_profiles up WHERE up.id = auth.uid())
  );

-- ============================================================================
-- 2. RBAC: role_permissions table & has_permission / get_my_permissions RPCs
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role public.app_role NOT NULL,
  permission TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role, permission)
);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view permissions for their roles" ON public.role_permissions;
CREATE POLICY "Users can view permissions for their roles"
  ON public.role_permissions
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid() AND ur.role = role_permissions.role
    )
  );

DROP POLICY IF EXISTS "Service role manages role permissions" ON public.role_permissions;
CREATE POLICY "Service role manages role permissions"
  ON public.role_permissions
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.role_permissions FROM anon, authenticated;

INSERT INTO public.role_permissions (role, permission, description)
VALUES
  -- admin: full super-admin capabilities
  ('admin', 'admin.access', 'Access admin console'),
  ('admin', 'users.read', 'View user accounts and profiles'),
  ('admin', 'users.manage', 'Ban, suspend, or reactivate user accounts'),
  ('admin', 'roles.manage', 'Grant or revoke staff roles'),
  ('admin', 'membership.grant', 'Manually grant, extend, or revoke memberships'),
  ('admin', 'billing.read', 'View membership plans, subscribers, and billing orders'),
  ('admin', 'billing.manage', 'Manage membership plans, manual orders, refunds, and exports'),
  ('admin', 'ads.read', 'View advertisers, settlements, ad slots, ads, and analytics'),
  ('admin', 'ads.manage', 'Manage advertisers, ad slots, and ad creatives'),
  ('admin', 'ads.settlements', 'Manage advertiser billing settlements'),
  ('admin', 'audit.read', 'View admin activity, security, and ad operation audit logs'),
  -- ops_admin: member & billing operations (no role escalation)
  ('ops_admin', 'admin.access', 'Access admin console'),
  ('ops_admin', 'users.read', 'View user accounts and profiles'),
  ('ops_admin', 'users.manage', 'Ban, suspend, or reactivate user accounts'),
  ('ops_admin', 'membership.grant', 'Manually grant, extend, or revoke memberships'),
  ('ops_admin', 'billing.read', 'View membership plans, subscribers, and billing orders'),
  ('ops_admin', 'billing.manage', 'Manage membership plans, manual orders, refunds, and exports'),
  ('ops_admin', 'audit.read', 'View admin activity, security, and ad operation audit logs'),
  -- ad_manager: advertisers, settlements, ad slots, and creatives
  ('ad_manager', 'admin.access', 'Access admin console'),
  ('ad_manager', 'ads.read', 'View advertisers, settlements, ad slots, ads, and analytics'),
  ('ad_manager', 'ads.manage', 'Manage advertisers, ad slots, and ad creatives'),
  ('ad_manager', 'ads.settlements', 'Manage advertiser billing settlements'),
  -- finance_viewer: read-only financial and commercial visibility
  ('finance_viewer', 'admin.access', 'Access admin console'),
  ('finance_viewer', 'users.read', 'View user accounts and profiles'),
  ('finance_viewer', 'billing.read', 'View membership plans, subscribers, and billing orders'),
  ('finance_viewer', 'ads.read', 'View advertisers, settlements, ad slots, ads, and analytics'),
  ('finance_viewer', 'audit.read', 'View admin activity, security, and ad operation audit logs'),
  -- moderator: user safety moderation
  ('moderator', 'admin.access', 'Access admin console'),
  ('moderator', 'users.read', 'View user accounts and profiles'),
  ('moderator', 'users.manage', 'Ban, suspend, or reactivate user accounts')
ON CONFLICT (role, permission) DO NOTHING;

CREATE OR REPLACE FUNCTION public.has_permission(_user_id uuid, _perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN _user_id IS NULL OR _perm IS NULL OR btrim(_perm) = '' THEN false
    WHEN public.is_user_banned(_user_id) THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role = ur.role
      WHERE ur.user_id = _user_id
        AND (ur.role = 'admin' OR rp.permission = _perm)
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.has_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_permission(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_my_permissions()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR public.is_user_banned(auth.uid()) THEN ARRAY[]::text[]
    ELSE COALESCE(
      (
        SELECT array_agg(DISTINCT rp.permission ORDER BY rp.permission)
        FROM public.user_roles ur
        JOIN public.role_permissions rp ON rp.role = ur.role
        WHERE ur.user_id = auth.uid()
      ),
      ARRAY[]::text[]
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.get_my_permissions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_permissions() TO authenticated;

-- Allow authorized staff roles to read profiles and audit logs according to RBAC.
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.user_profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.user_profiles
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'users.read'));

DROP POLICY IF EXISTS "Only admins can view admin activity logs" ON public.admin_activity_logs;
CREATE POLICY "Only admins can view admin activity logs"
  ON public.admin_activity_logs
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'audit.read'));

DROP POLICY IF EXISTS "Admins can view security events" ON public.security_events;
CREATE POLICY "Admins can view security events"
  ON public.security_events
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'audit.read'));

-- ============================================================================
-- 3. Membership plans, subscribers hardening, billing orders, webhook idempotency
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.membership_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'vip')),
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('month', 'year', 'lifetime')),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  stripe_price_id TEXT UNIQUE,
  stripe_product_id TEXT,
  trial_days INTEGER NOT NULL DEFAULT 0 CHECK (trial_days >= 0 AND trial_days <= 90),
  entitlements JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.membership_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view active membership plans" ON public.membership_plans;
CREATE POLICY "Anyone can view active membership plans"
  ON public.membership_plans
  FOR SELECT
  USING (is_active = true);

DROP POLICY IF EXISTS "Billing staff can view all membership plans" ON public.membership_plans;
CREATE POLICY "Billing staff can view all membership plans"
  ON public.membership_plans
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'billing.read'));

DROP POLICY IF EXISTS "Service role manages membership plans" ON public.membership_plans;
CREATE POLICY "Service role manages membership plans"
  ON public.membership_plans
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.membership_plans FROM anon, authenticated;

DROP TRIGGER IF EXISTS update_membership_plans_updated_at ON public.membership_plans;
CREATE TRIGGER update_membership_plans_updated_at
  BEFORE UPDATE ON public.membership_plans
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.membership_plans (
  code, name, description, tier, billing_interval, price_cents, currency,
  stripe_price_id, stripe_product_id, trial_days, entitlements, is_active, sort_order
)
VALUES
  (
    'basic-monthly',
    '基础会员 · 月卡',
    '全站免广告、解锁专属方块皮肤、会员徽章、无限次修改用户名与更高好友上限。',
    'basic',
    'month',
    250,
    'USD',
    'price_1T961qF4CYq82E9ikhWvVEsG',
    'prod_U7Khy2dWGT2wzQ',
    0,
    '{"ad_free": true, "exclusive_skins": ["tetrio", "3d", "colorful", "hui"], "member_badge": "basic", "unlimited_username_change": true, "friend_limit": 200, "exclusive_events": true}'::jsonb,
    true,
    10
  ),
  (
    'basic-yearly',
    '基础会员 · 年卡',
    '包含月卡全部权益，年付更省 17%，并享有 300 好友上限与优先支持。',
    'basic',
    'year',
    2500,
    'USD',
    'price_1T962NF4CYq82E9iJBFEORiH',
    'prod_U7KhzaJWFtQZuI',
    0,
    '{"ad_free": true, "exclusive_skins": ["tetrio", "3d", "colorful", "hui"], "member_badge": "basic", "unlimited_username_change": true, "friend_limit": 300, "exclusive_events": true}'::jsonb,
    true,
    20
  ),
  (
    'vip-monthly',
    'VIP 会员 · 月卡（预留）',
    '预留高阶 VIP 月度套餐，待配置 Stripe Price ID 后由后台启用上架。',
    'vip',
    'month',
    600,
    'USD',
    NULL,
    NULL,
    0,
    '{"ad_free": true, "exclusive_skins": ["tetrio", "3d", "colorful", "hui"], "member_badge": "vip", "unlimited_username_change": true, "friend_limit": 500, "exclusive_events": true}'::jsonb,
    false,
    30
  ),
  (
    'vip-yearly',
    'VIP 会员 · 年卡（预留）',
    '预留高阶 VIP 年度套餐，待配置 Stripe Price ID 后由后台启用上架。',
    'vip',
    'year',
    6000,
    'USD',
    NULL,
    NULL,
    0,
    '{"ad_free": true, "exclusive_skins": ["tetrio", "3d", "colorful", "hui"], "member_badge": "vip", "unlimited_username_change": true, "friend_limit": 1000, "exclusive_events": true}'::jsonb,
    false,
    40
  )
ON CONFLICT (code) DO NOTHING;

-- Safely deduplicate any duplicate subscribers rows by user_id before adding UNIQUE (user_id).
DELETE FROM public.subscribers s
USING (
  SELECT id,
         row_number() OVER (
           PARTITION BY user_id
           ORDER BY subscribed DESC, subscription_end DESC NULLS LAST, updated_at DESC, created_at DESC
         ) AS rn
  FROM public.subscribers
  WHERE user_id IS NOT NULL
) d
WHERE s.id = d.id AND d.rn > 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscribers_user_id_key'
      AND conrelid = 'public.subscribers'::regclass
  ) THEN
    ALTER TABLE public.subscribers ADD CONSTRAINT subscribers_user_id_key UNIQUE (user_id);
  END IF;
END $$;

ALTER TABLE public.subscribers
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS plan_code TEXT REFERENCES public.membership_plans(code) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'stripe',
  ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS current_period_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscribers_status_check'
      AND conrelid = 'public.subscribers'::regclass
  ) THEN
    ALTER TABLE public.subscribers
      ADD CONSTRAINT subscribers_status_check
      CHECK (status IN ('inactive', 'active', 'trialing', 'past_due', 'canceled', 'expired'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscribers_source_check'
      AND conrelid = 'public.subscribers'::regclass
  ) THEN
    ALTER TABLE public.subscribers
      ADD CONSTRAINT subscribers_source_check
      CHECK (source IN ('stripe', 'manual', 'voucher'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_subscribers_stripe_customer_id
  ON public.subscribers(stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subscribers_status_end
  ON public.subscribers(status, subscription_end);

-- Backfill status for existing active rows.
UPDATE public.subscribers
SET status = CASE
  WHEN subscribed = true AND (subscription_end IS NULL OR subscription_end > now()) THEN 'active'
  WHEN subscribed = true AND subscription_end <= now() THEN 'expired'
  ELSE 'inactive'
END
WHERE status = 'inactive' AND subscribed = true;

-- Maintain strict RLS: clients can only read their own row; billing writes are service_role only.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.subscribers FROM anon, authenticated;

DROP POLICY IF EXISTS "Admins can view all subscriptions for management" ON public.subscribers;
CREATE POLICY "Admins can view all subscriptions for management"
  ON public.subscribers
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'billing.read'));

-- Keep user_profiles.subscription_tier / user_type / friend_limit synced from subscribers.
CREATE OR REPLACE FUNCTION public.sync_subscriber_to_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid;
  _effective_active boolean;
  _tier text;
  _user_type text;
  _friend_limit integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    _uid := OLD.user_id;
    IF _uid IS NOT NULL THEN
      UPDATE public.user_profiles
      SET subscription_tier = 'free',
          user_type = CASE WHEN user_type = 'admin' THEN 'admin' ELSE 'regular' END,
          friend_limit = 50
      WHERE id = _uid;
    END IF;
    RETURN OLD;
  END IF;

  _uid := NEW.user_id;
  IF _uid IS NULL THEN
    RETURN NEW;
  END IF;

  _effective_active := NEW.subscribed = true
    AND NEW.status IN ('active', 'trialing', 'past_due')
    AND (NEW.subscription_end IS NULL OR NEW.subscription_end > now());

  IF _effective_active THEN
    _tier := COALESCE(NULLIF(NEW.subscription_tier, ''), 'basic');
    _user_type := CASE WHEN _tier = 'vip' THEN 'vip' ELSE 'premium' END;
    _friend_limit := COALESCE(NEW.friend_limit, CASE WHEN _tier = 'vip' THEN 500 ELSE 200 END);
  ELSE
    _tier := 'free';
    _user_type := 'regular';
    _friend_limit := 50;
  END IF;

  UPDATE public.user_profiles
  SET subscription_tier = _tier,
      user_type = CASE WHEN user_type = 'admin' THEN 'admin' ELSE _user_type END,
      friend_limit = _friend_limit
  WHERE id = _uid;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_subscriber_to_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_subscriber_to_profile_trigger ON public.subscribers;
CREATE TRIGGER sync_subscriber_to_profile_trigger
  AFTER INSERT OR UPDATE OR DELETE ON public.subscribers
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_subscriber_to_profile();

-- Update safe subscription RPCs to honor RBAC and expiry.
CREATE OR REPLACE FUNCTION public.get_subscribers_safe()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  masked_email text,
  stripe_status text,
  subscribed boolean,
  subscription_tier text,
  subscription_end timestamptz,
  friend_limit integer,
  username_changes_used integer,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Access denied: Authentication required';
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.user_id,
    substr(s.email, 1, 3) || '***@' || split_part(s.email, '@', 2) AS masked_email,
    CASE
      WHEN s.stripe_customer_id IS NOT NULL THEN 'has_stripe_id'
      ELSE 'no_stripe_id'
    END AS stripe_status,
    (s.subscribed = true AND s.status IN ('active', 'trialing', 'past_due') AND (s.subscription_end IS NULL OR s.subscription_end > now())) AS subscribed,
    s.subscription_tier,
    s.subscription_end,
    s.friend_limit,
    s.username_changes_used,
    s.created_at,
    s.updated_at
  FROM public.subscribers s
  WHERE
    s.user_id = auth.uid()
    OR (s.email = auth.email() AND s.user_id IS NULL)
    OR public.has_permission(auth.uid(), 'billing.read');
END;
$$;

REVOKE ALL ON FUNCTION public.get_subscribers_safe() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_subscribers_safe() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_user_subscription_status(check_user_id uuid DEFAULT auth.uid())
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result json;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Access denied: Authentication required';
  END IF;

  IF check_user_id != auth.uid() AND NOT public.has_permission(auth.uid(), 'billing.read') THEN
    RAISE EXCEPTION 'Access denied: Cannot check other users subscription status';
  END IF;

  SELECT json_build_object(
    'subscribed', (s.subscribed = true AND s.status IN ('active', 'trialing', 'past_due') AND (s.subscription_end IS NULL OR s.subscription_end > now())),
    'status', s.status,
    'plan_code', s.plan_code,
    'source', s.source,
    'subscription_tier', s.subscription_tier,
    'subscription_end', s.subscription_end,
    'cancel_at_period_end', s.cancel_at_period_end,
    'friend_limit', s.friend_limit,
    'username_changes_used', s.username_changes_used
  ) INTO result
  FROM public.subscribers s
  WHERE s.user_id = check_user_id;

  IF result IS NULL THEN
    result := json_build_object(
      'subscribed', false,
      'status', 'inactive',
      'plan_code', null,
      'source', null,
      'subscription_tier', null,
      'subscription_end', null,
      'cancel_at_period_end', false,
      'friend_limit', 50,
      'username_changes_used', 0
    );
  END IF;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_subscription_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_subscription_status(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_user_subscription_tier(_user_id uuid DEFAULT auth.uid())
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(s.subscription_tier, 'free')
  FROM public.subscribers s
  WHERE s.user_id = _user_id
    AND s.subscribed = true
    AND s.status IN ('active', 'trialing', 'past_due')
    AND (s.subscription_end IS NULL OR s.subscription_end > now())
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_user_subscription_tier(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_subscription_tier(uuid) TO authenticated, service_role;

-- Billing orders ledger (Stripe + manual WeChat/Alipay/bank/comp)
CREATE TABLE IF NOT EXISTS public.billing_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no TEXT NOT NULL UNIQUE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  plan_code TEXT REFERENCES public.membership_plans(code) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('stripe', 'manual_wechat', 'manual_alipay', 'manual_bank', 'comp')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded', 'failed', 'void')),
  external_ref TEXT,
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  operator_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  paid_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_orders_user_created
  ON public.billing_orders(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_billing_orders_status_paid
  ON public.billing_orders(status, paid_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_orders_channel_external_ref
  ON public.billing_orders(channel, external_ref)
  WHERE external_ref IS NOT NULL;

ALTER TABLE public.billing_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own billing orders" ON public.billing_orders;
CREATE POLICY "Users can view own billing orders"
  ON public.billing_orders
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Billing staff can view all billing orders" ON public.billing_orders;
CREATE POLICY "Billing staff can view all billing orders"
  ON public.billing_orders
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'billing.read'));

DROP POLICY IF EXISTS "Service role manages billing orders" ON public.billing_orders;
CREATE POLICY "Service role manages billing orders"
  ON public.billing_orders
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.billing_orders FROM anon, authenticated;

DROP TRIGGER IF EXISTS update_billing_orders_updated_at ON public.billing_orders;
CREATE TRIGGER update_billing_orders_updated_at
  BEFORE UPDATE ON public.billing_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Stripe webhook idempotency & out-of-order guard table (service_role only)
CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  event_created_at TIMESTAMPTZ NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'processed' CHECK (status IN ('processed', 'ignored', 'failed')),
  payload_summary JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_stripe_webhook_events_type_created
  ON public.stripe_webhook_events(event_type, event_created_at DESC);

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role manages stripe webhook events" ON public.stripe_webhook_events;
CREATE POLICY "Service role manages stripe webhook events"
  ON public.stripe_webhook_events
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE ALL ON TABLE public.stripe_webhook_events FROM anon, authenticated;

-- ============================================================================
-- 4. Advertisers, settlements, ad slots, and advertisements hardening
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.advertisers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  industry TEXT,
  website_url TEXT CHECK (website_url IS NULL OR website_url ~* '^https://'),
  logo_url TEXT CHECK (logo_url IS NULL OR logo_url ~* '^https://'),
  license_no TEXT,
  license_doc_url TEXT CHECK (license_doc_url IS NULL OR license_doc_url ~* '^https://'),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected', 'suspended')),
  review_notes TEXT,
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL CHECK (contact_email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
  contact_phone TEXT,
  contract_start DATE,
  contract_end DATE,
  total_budget_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_budget_cents >= 0),
  spent_cents INTEGER NOT NULL DEFAULT 0 CHECK (spent_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY' CHECK (currency ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (contract_end IS NULL OR contract_start IS NULL OR contract_end >= contract_start)
);

CREATE INDEX IF NOT EXISTS idx_advertisers_review_status
  ON public.advertisers(review_status, status);

ALTER TABLE public.advertisers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Ad staff can view advertisers" ON public.advertisers;
CREATE POLICY "Ad staff can view advertisers"
  ON public.advertisers
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'ads.read'));

DROP POLICY IF EXISTS "Service role manages advertisers" ON public.advertisers;
CREATE POLICY "Service role manages advertisers"
  ON public.advertisers
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.advertisers FROM anon, authenticated;

DROP TRIGGER IF EXISTS update_advertisers_updated_at ON public.advertisers;
CREATE TRIGGER update_advertisers_updated_at
  BEFORE UPDATE ON public.advertisers
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.advertiser_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  advertiser_id UUID NOT NULL REFERENCES public.advertisers(id) ON DELETE RESTRICT,
  billing_period TEXT NOT NULL,
  billing_model TEXT NOT NULL DEFAULT 'fixed' CHECK (billing_model IN ('fixed', 'cpm', 'cpc')),
  impressions_billed INTEGER NOT NULL DEFAULT 0 CHECK (impressions_billed >= 0),
  clicks_billed INTEGER NOT NULL DEFAULT 0 CHECK (clicks_billed >= 0),
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CNY' CHECK (currency ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'invoiced', 'paid', 'void')),
  invoice_no TEXT,
  paid_at TIMESTAMPTZ,
  operator_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_advertiser_settlements_advertiser_period
  ON public.advertiser_settlements(advertiser_id, billing_period DESC);

ALTER TABLE public.advertiser_settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Ad staff can view advertiser settlements" ON public.advertiser_settlements;
CREATE POLICY "Ad staff can view advertiser settlements"
  ON public.advertiser_settlements
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'ads.read'));

DROP POLICY IF EXISTS "Service role manages advertiser settlements" ON public.advertiser_settlements;
CREATE POLICY "Service role manages advertiser settlements"
  ON public.advertiser_settlements
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.advertiser_settlements FROM anon, authenticated;

DROP TRIGGER IF EXISTS update_advertiser_settlements_updated_at ON public.advertiser_settlements;
CREATE TRIGGER update_advertiser_settlements_updated_at
  BEFORE UPDATE ON public.advertiser_settlements
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Ad slots: explicitly limited to 4 non-intrusive non-core placements (no popup).
CREATE TABLE IF NOT EXISTS public.ad_slots (
  code TEXT PRIMARY KEY CHECK (code IN ('lobby_bottom', 'leaderboard_sidebar', 'post_match_card', 'profile_banner')),
  name TEXT NOT NULL,
  description TEXT,
  placement_page TEXT NOT NULL,
  recommended_width INTEGER NOT NULL CHECK (recommended_width > 0),
  recommended_height INTEGER NOT NULL CHECK (recommended_height > 0),
  max_ads_per_view INTEGER NOT NULL DEFAULT 1 CHECK (max_ads_per_view BETWEEN 1 AND 3),
  rotation_mode TEXT NOT NULL DEFAULT 'weighted' CHECK (rotation_mode IN ('weighted', 'priority')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ad_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view active ad slots" ON public.ad_slots;
CREATE POLICY "Anyone can view active ad slots"
  ON public.ad_slots
  FOR SELECT
  USING (is_active = true);

DROP POLICY IF EXISTS "Ad staff can view all ad slots" ON public.ad_slots;
CREATE POLICY "Ad staff can view all ad slots"
  ON public.ad_slots
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'ads.read'));

DROP POLICY IF EXISTS "Service role manages ad slots" ON public.ad_slots;
CREATE POLICY "Service role manages ad slots"
  ON public.ad_slots
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.ad_slots FROM anon, authenticated;

DROP TRIGGER IF EXISTS update_ad_slots_updated_at ON public.ad_slots;
CREATE TRIGGER update_ad_slots_updated_at
  BEFORE UPDATE ON public.ad_slots
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.ad_slots (
  code, name, description, placement_page,
  recommended_width, recommended_height, max_ads_per_view, rotation_mode, is_active
)
VALUES
  (
    'lobby_bottom',
    '大厅底部通栏',
    '位于赛事大厅底部的响应式赞助横幅，不遮挡赛事入口与对局区域。',
    'home',
    728,
    90,
    1,
    'weighted',
    true
  ),
  (
    'leaderboard_sidebar',
    '排行榜侧边/底部赞助位',
    '位于排行榜非核心区域的赞助展示位，桌面端侧栏、移动端折叠为底部卡片。',
    'leaderboard',
    300,
    250,
    1,
    'weighted',
    true
  ),
  (
    'post_match_card',
    '赛后结算推荐卡片',
    '对局结束后的轻量赞助条，置于结算按钮下方，不打断再赛与回放操作。',
    'post_match',
    468,
    90,
    1,
    'weighted',
    true
  ),
  (
    'profile_banner',
    '个人中心底部横幅',
    '个人战绩与回放页底部的轻量展示位，仅对免费用户展示。',
    'profile',
    728,
    90,
    1,
    'weighted',
    true
  )
ON CONFLICT (code) DO NOTHING;

-- Drop legacy position CHECK constraint(s) on advertisements so slot_code is authoritative.
DO $$
DECLARE
  _con record;
BEGIN
  FOR _con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.advertisements'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%position%'
  LOOP
    EXECUTE format('ALTER TABLE public.advertisements DROP CONSTRAINT IF EXISTS %I', _con.conname);
  END LOOP;
END $$;

ALTER TABLE public.advertisements
  ADD COLUMN IF NOT EXISTS slot_code TEXT REFERENCES public.ad_slots(code) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS advertiser_id UUID REFERENCES public.advertisers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS weight INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Migrate existing rows cleanly into the 4 canonical slots and sanitize URLs / date ranges.
UPDATE public.advertisements
SET
  slot_code = CASE
    WHEN slot_code IN ('lobby_bottom', 'leaderboard_sidebar', 'post_match_card', 'profile_banner') THEN slot_code
    WHEN position IN ('lobby_bottom', 'bottom', 'bottom_banner') THEN 'lobby_bottom'
    WHEN position IN ('leaderboard_sidebar', 'left', 'right', 'left_sidebar', 'right_sidebar') THEN 'leaderboard_sidebar'
    WHEN position IN ('post_match_card') THEN 'post_match_card'
    WHEN position IN ('profile_banner', 'top', 'top_banner') THEN 'profile_banner'
    ELSE 'lobby_bottom'
  END,
  is_active = CASE
    WHEN position = 'popup' THEN false
    WHEN target_url IS NOT NULL AND btrim(target_url) <> '' AND target_url !~* '^https://' THEN false
    ELSE is_active
  END,
  target_url = CASE
    WHEN target_url IS NULL OR btrim(target_url) = '' THEN NULL
    WHEN target_url ~* '^https://' THEN btrim(target_url)
    ELSE NULL
  END,
  end_date = CASE
    WHEN start_date IS NOT NULL AND end_date IS NOT NULL AND end_date < start_date THEN start_date
    ELSE end_date
  END
WHERE slot_code IS NULL
   OR position = 'popup'
   OR (target_url IS NOT NULL AND (btrim(target_url) = '' OR target_url !~* '^https://'))
   OR (start_date IS NOT NULL AND end_date IS NOT NULL AND end_date < start_date);

-- Keep legacy position mirrored to slot_code for backwards readability.
UPDATE public.advertisements
SET position = slot_code
WHERE slot_code IS NOT NULL AND position IS DISTINCT FROM slot_code;

ALTER TABLE public.advertisements
  ALTER COLUMN slot_code SET DEFAULT 'lobby_bottom',
  ALTER COLUMN slot_code SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'advertisements_weight_check'
      AND conrelid = 'public.advertisements'::regclass
  ) THEN
    ALTER TABLE public.advertisements
      ADD CONSTRAINT advertisements_weight_check CHECK (weight BETWEEN 1 AND 1000);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'advertisements_review_status_check'
      AND conrelid = 'public.advertisements'::regclass
  ) THEN
    ALTER TABLE public.advertisements
      ADD CONSTRAINT advertisements_review_status_check
      CHECK (review_status IN ('pending', 'approved', 'rejected'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'advertisements_target_url_https_check'
      AND conrelid = 'public.advertisements'::regclass
  ) THEN
    ALTER TABLE public.advertisements
      ADD CONSTRAINT advertisements_target_url_https_check
      CHECK (target_url IS NULL OR target_url ~* '^https://');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'advertisements_date_range_check'
      AND conrelid = 'public.advertisements'::regclass
  ) THEN
    ALTER TABLE public.advertisements
      ADD CONSTRAINT advertisements_date_range_check
      CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_advertisements_slot_delivery
  ON public.advertisements(slot_code, is_active, review_status);

CREATE INDEX IF NOT EXISTS idx_advertisements_advertiser_id
  ON public.advertisements(advertiser_id)
  WHERE advertiser_id IS NOT NULL;

DROP TRIGGER IF EXISTS update_advertisements_updated_at ON public.advertisements;
CREATE TRIGGER update_advertisements_updated_at
  BEFORE UPDATE ON public.advertisements
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Tighten advertisements RLS: ad staff read, service_role writes only.
DROP POLICY IF EXISTS "Authenticated users can view all advertisements" ON public.advertisements;
DROP POLICY IF EXISTS "Admins can view advertisements" ON public.advertisements;
DROP POLICY IF EXISTS "Ad staff can view advertisements" ON public.advertisements;
CREATE POLICY "Ad staff can view advertisements"
  ON public.advertisements
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'ads.read'));

DROP POLICY IF EXISTS "Service role can manage advertisements" ON public.advertisements;
CREATE POLICY "Service role can manage advertisements"
  ON public.advertisements
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.advertisements FROM anon, authenticated;

-- Extend ad_impressions and ad_clicks with slot_code / session_id and tighten client writes.
ALTER TABLE public.ad_impressions
  ADD COLUMN IF NOT EXISTS slot_code TEXT REFERENCES public.ad_slots(code) ON DELETE SET NULL;

ALTER TABLE public.ad_clicks
  ADD COLUMN IF NOT EXISTS slot_code TEXT REFERENCES public.ad_slots(code) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS session_id TEXT;

CREATE INDEX IF NOT EXISTS idx_ad_impressions_dedup
  ON public.ad_impressions(ad_id, session_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_ad_impressions_slot_time
  ON public.ad_impressions(slot_code, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_ad_clicks_dedup
  ON public.ad_clicks(ad_id, session_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_ad_clicks_slot_time
  ON public.ad_clicks(slot_code, timestamp DESC);

-- Route all impression/click writes through record_ad_event() RPC (no direct client table inserts).
DROP POLICY IF EXISTS "Anyone can insert impressions" ON public.ad_impressions;
DROP POLICY IF EXISTS "Insert own impressions" ON public.ad_impressions;
DROP POLICY IF EXISTS "Admins can view all impressions" ON public.ad_impressions;
DROP POLICY IF EXISTS "Ad staff can view all impressions" ON public.ad_impressions;
CREATE POLICY "Ad staff can view all impressions"
  ON public.ad_impressions
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'ads.read'));

DROP POLICY IF EXISTS "Service role manages impressions" ON public.ad_impressions;
CREATE POLICY "Service role manages impressions"
  ON public.ad_impressions
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.ad_impressions FROM anon, authenticated;

DROP POLICY IF EXISTS "Anyone can insert clicks" ON public.ad_clicks;
DROP POLICY IF EXISTS "Insert own clicks" ON public.ad_clicks;
DROP POLICY IF EXISTS "Admins can view all clicks" ON public.ad_clicks;
DROP POLICY IF EXISTS "Ad staff can view all clicks" ON public.ad_clicks;
CREATE POLICY "Ad staff can view all clicks"
  ON public.ad_clicks
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'ads.read'));

DROP POLICY IF EXISTS "Service role manages clicks" ON public.ad_clicks;
CREATE POLICY "Service role manages clicks"
  ON public.ad_clicks
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.ad_clicks FROM anon, authenticated;

-- Update ad_management_logs & ad-images storage policies to honor ads.read / ads.manage RBAC.
DROP POLICY IF EXISTS "Admins can view logs" ON public.ad_management_logs;
DROP POLICY IF EXISTS "Ad staff can view logs" ON public.ad_management_logs;
CREATE POLICY "Ad staff can view logs"
  ON public.ad_management_logs
  FOR SELECT
  TO authenticated
  USING (public.has_permission(auth.uid(), 'ads.read') OR public.has_permission(auth.uid(), 'audit.read'));

DROP POLICY IF EXISTS "Admins can insert logs" ON public.ad_management_logs;
DROP POLICY IF EXISTS "Service role manages ad logs" ON public.ad_management_logs;
CREATE POLICY "Service role manages ad logs"
  ON public.ad_management_logs
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON TABLE public.ad_management_logs FROM anon, authenticated;

DROP POLICY IF EXISTS "Admins can upload ad images" ON storage.objects;
DROP POLICY IF EXISTS "Ad managers can upload ad images" ON storage.objects;
CREATE POLICY "Ad managers can upload ad images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'ad-images' AND public.has_permission(auth.uid(), 'ads.manage'));

DROP POLICY IF EXISTS "Admins can delete ad images" ON storage.objects;
DROP POLICY IF EXISTS "Ad managers can delete ad images" ON storage.objects;
CREATE POLICY "Ad managers can delete ad images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'ad-images' AND public.has_permission(auth.uid(), 'ads.manage'));

-- ============================================================================
-- 5. Upgraded get_public_ads & atomic record_ad_event RPCs
-- ============================================================================

DROP FUNCTION IF EXISTS public.get_public_ads(text);

CREATE OR REPLACE FUNCTION public.get_public_ads(_slot_code text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  slot_code text,
  ad_position text,
  title text,
  content text,
  image_url text,
  target_url text,
  region text,
  language text,
  weight integer,
  priority integer,
  frequency_cap integer,
  ab_test_group text,
  start_date timestamptz,
  end_date timestamptz,
  advertiser_brand text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    a.id,
    a.slot_code,
    a.slot_code AS ad_position,
    a.title,
    a.content,
    a.image_url,
    a.target_url,
    a.region,
    a.language,
    a.weight,
    COALESCE(a.priority, 0) AS priority,
    a.frequency_cap,
    a.ab_test_group,
    a.start_date,
    a.end_date,
    adv.brand_name AS advertiser_brand
  FROM public.advertisements a
  JOIN public.ad_slots sl ON sl.code = a.slot_code
  LEFT JOIN public.advertisers adv ON adv.id = a.advertiser_id
  WHERE a.is_active = true
    AND a.review_status = 'approved'
    AND sl.is_active = true
    AND (_slot_code IS NULL OR a.slot_code = _slot_code)
    AND (a.start_date IS NULL OR a.start_date <= now())
    AND (a.end_date IS NULL OR a.end_date >= now())
    AND (a.budget IS NULL OR COALESCE(a.spent, 0) < a.budget)
    AND (a.target_url IS NULL OR a.target_url ~* '^https://')
    AND (
      a.advertiser_id IS NULL
      OR (
        adv.review_status = 'approved'
        AND adv.status = 'active'
        AND (adv.contract_start IS NULL OR adv.contract_start <= CURRENT_DATE)
        AND (adv.contract_end IS NULL OR adv.contract_end >= CURRENT_DATE)
        AND (adv.total_budget_cents = 0 OR adv.spent_cents < adv.total_budget_cents)
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.subscribers s
      WHERE auth.uid() IS NOT NULL
        AND s.user_id = auth.uid()
        AND s.subscribed = true
        AND s.status IN ('active', 'trialing', 'past_due')
        AND (s.subscription_end IS NULL OR s.subscription_end > now())
    )
  ORDER BY a.priority DESC NULLS LAST, a.weight DESC, a.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.get_public_ads(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_ads(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_ad_event(
  _ad_id uuid,
  _event_type text,
  _slot_code text DEFAULT NULL,
  _session_id text DEFAULT NULL,
  _region text DEFAULT NULL,
  _language text DEFAULT NULL,
  _device_type text DEFAULT NULL,
  _clicked_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _ad record;
  _clean_session text;
  _dedup_window interval;
  _recent_exists boolean := false;
  _safe_clicked_url text := NULL;
BEGIN
  IF _ad_id IS NULL OR _event_type NOT IN ('impression', 'click') THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'invalid_params');
  END IF;

  -- Active paid members are ad-free; ignore tracking events for them.
  IF _uid IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.subscribers s
    WHERE s.user_id = _uid
      AND s.subscribed = true
      AND s.status IN ('active', 'trialing', 'past_due')
      AND (s.subscription_end IS NULL OR s.subscription_end > now())
  ) THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'member_ad_free');
  END IF;

  SELECT a.id, a.slot_code, a.target_url
  INTO _ad
  FROM public.advertisements a
  JOIN public.ad_slots sl ON sl.code = a.slot_code
  LEFT JOIN public.advertisers adv ON adv.id = a.advertiser_id
  WHERE a.id = _ad_id
    AND a.is_active = true
    AND a.review_status = 'approved'
    AND sl.is_active = true
    AND (_slot_code IS NULL OR a.slot_code = _slot_code)
    AND (a.start_date IS NULL OR a.start_date <= now())
    AND (a.end_date IS NULL OR a.end_date >= now())
    AND (a.budget IS NULL OR COALESCE(a.spent, 0) < a.budget)
    AND (
      a.advertiser_id IS NULL
      OR (
        adv.review_status = 'approved'
        AND adv.status = 'active'
        AND (adv.contract_start IS NULL OR adv.contract_start <= CURRENT_DATE)
        AND (adv.contract_end IS NULL OR adv.contract_end >= CURRENT_DATE)
        AND (adv.total_budget_cents = 0 OR adv.spent_cents < adv.total_budget_cents)
      )
    );

  IF NOT FOUND THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'ad_not_eligible');
  END IF;

  _clean_session := left(COALESCE(NULLIF(btrim(_session_id), ''), COALESCE(_uid::text, 'anon')), 128);
  _dedup_window := CASE WHEN _event_type = 'click' THEN interval '30 seconds' ELSE interval '60 seconds' END;

  IF _event_type = 'impression' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.ad_impressions ai
      WHERE ai.ad_id = _ad.id
        AND ai.session_id = _clean_session
        AND ai.timestamp > now() - _dedup_window
    ) INTO _recent_exists;

    IF _recent_exists THEN
      RETURN jsonb_build_object('recorded', false, 'reason', 'deduplicated');
    END IF;

    INSERT INTO public.ad_impressions (
      ad_id, slot_code, user_id, region, language, device_type, session_id
    ) VALUES (
      _ad.id,
      _ad.slot_code,
      _uid,
      left(NULLIF(btrim(COALESCE(_region, '')), ''), 16),
      left(NULLIF(btrim(COALESCE(_language, '')), ''), 16),
      left(NULLIF(btrim(COALESCE(_device_type, '')), ''), 32),
      _clean_session
    );

    UPDATE public.advertisements
    SET impressions = impressions + 1
    WHERE id = _ad.id;

    RETURN jsonb_build_object('recorded', true, 'event_type', 'impression');
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM public.ad_clicks ac
      WHERE ac.ad_id = _ad.id
        AND ac.session_id = _clean_session
        AND ac.timestamp > now() - _dedup_window
    ) INTO _recent_exists;

    IF _recent_exists THEN
      RETURN jsonb_build_object('recorded', false, 'reason', 'deduplicated');
    END IF;

    IF _clicked_url IS NOT NULL AND btrim(_clicked_url) ~* '^https://' THEN
      _safe_clicked_url := left(btrim(_clicked_url), 2048);
    ELSE
      _safe_clicked_url := _ad.target_url;
    END IF;

    INSERT INTO public.ad_clicks (
      ad_id, slot_code, user_id, region, language, device_type, clicked_url, session_id
    ) VALUES (
      _ad.id,
      _ad.slot_code,
      _uid,
      left(NULLIF(btrim(COALESCE(_region, '')), ''), 16),
      left(NULLIF(btrim(COALESCE(_language, '')), ''), 16),
      left(NULLIF(btrim(COALESCE(_device_type, '')), ''), 32),
      _safe_clicked_url,
      _clean_session
    );

    UPDATE public.advertisements
    SET clicks = clicks + 1
    WHERE id = _ad.id;

    RETURN jsonb_build_object('recorded', true, 'event_type', 'click');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.record_ad_event(uuid, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ad_event(uuid, text, text, text, text, text, text, text) TO anon, authenticated;
