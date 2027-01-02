export const FREE_SKIN_IDS = ['wood', 'flat', 'classic'] as const;
export const MEMBER_EXCLUSIVE_SKIN_IDS = ['tetrio', '3d', 'colorful', 'hui'] as const;

export interface SubscriptionSnapshot {
  subscribed: boolean;
  status?: string | null;
  plan_code?: string | null;
  source?: string | null;
  subscription_tier: string | null;
  subscription_end: string | null;
  cancel_at_period_end?: boolean;
}

export interface PlanEntitlementsPayload {
  ad_free?: boolean;
  exclusive_skins?: string[];
  member_badge?: string;
  unlimited_username_change?: boolean;
  friend_limit?: number;
  exclusive_events?: boolean;
}

export interface MemberEntitlements {
  isMember: boolean;
  tier: 'free' | 'basic' | 'vip';
  adFree: boolean;
  unlockedSkins: string[];
  unlimitedUsernameChange: boolean;
  friendLimit: number;
  memberBadge: 'none' | 'basic' | 'vip';
}

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(['active', 'trialing', 'past_due']);

export function isSubscriptionEffectivelyActive(
  subscription?: SubscriptionSnapshot | null,
  nowMs: number = Date.now(),
): boolean {
  if (!subscription?.subscribed) return false;
  if (subscription.status && !ACTIVE_SUBSCRIPTION_STATUSES.has(subscription.status)) {
    return false;
  }
  if (!subscription.subscription_end) return true;
  const endMs = new Date(subscription.subscription_end).getTime();
  if (Number.isNaN(endMs)) return false;
  return endMs > nowMs;
}

export function deriveMemberEntitlements(
  subscription?: SubscriptionSnapshot | null,
  planEntitlements?: PlanEntitlementsPayload | Record<string, unknown> | null,
  nowMs: number = Date.now(),
): MemberEntitlements {
  if (!isSubscriptionEffectivelyActive(subscription, nowMs)) {
    return {
      isMember: false,
      tier: 'free',
      adFree: false,
      unlockedSkins: [...FREE_SKIN_IDS],
      unlimitedUsernameChange: false,
      friendLimit: 50,
      memberBadge: 'none',
    };
  }

  const rawTier = (subscription?.subscription_tier || 'basic').toLowerCase();
  const tier: 'basic' | 'vip' = rawTier === 'vip' ? 'vip' : 'basic';
  const payload = (planEntitlements ?? {}) as PlanEntitlementsPayload;

  const extraSkins = Array.isArray(payload.exclusive_skins)
    ? payload.exclusive_skins.filter((s): s is string => typeof s === 'string' && s.length > 0)
    : [...MEMBER_EXCLUSIVE_SKIN_IDS];

  const unlockedSkins = Array.from(new Set<string>([...FREE_SKIN_IDS, ...extraSkins]));
  const rawFriendLimit = Number(payload.friend_limit);
  const friendLimit =
    Number.isFinite(rawFriendLimit) && rawFriendLimit > 0
      ? Math.round(rawFriendLimit)
      : tier === 'vip'
        ? 500
        : 200;

  const badge: 'basic' | 'vip' =
    payload.member_badge === 'vip' || tier === 'vip' ? 'vip' : 'basic';

  return {
    isMember: true,
    tier,
    adFree: payload.ad_free !== false,
    unlockedSkins,
    unlimitedUsernameChange: payload.unlimited_username_change !== false,
    friendLimit,
    memberBadge: badge,
  };
}

export function isMemberExclusiveSkin(skinId: string): boolean {
  return (MEMBER_EXCLUSIVE_SKIN_IDS as readonly string[]).includes(skinId);
}

export function isSkinUnlocked(skinId: string, entitlements: MemberEntitlements): boolean {
  if ((FREE_SKIN_IDS as readonly string[]).includes(skinId)) return true;
  return entitlements.unlockedSkins.includes(skinId);
}
