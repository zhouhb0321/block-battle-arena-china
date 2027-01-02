import { describe, expect, it } from 'vitest';
import {
  deriveMemberEntitlements,
  isMemberExclusiveSkin,
  isSkinUnlocked,
  isSubscriptionEffectivelyActive,
  MEMBER_EXCLUSIVE_SKIN_IDS,
} from '../entitlements';

describe('entitlements', () => {
  const now = Date.parse('2027-01-02T12:00:00.000Z');

  it('treats inactive or expired subscriptions as free tier', () => {
    expect(
      deriveMemberEntitlements(
        {
          subscribed: false,
          subscription_tier: null,
          subscription_end: null,
        },
        null,
        now,
      ).adFree,
    ).toBe(false);

    expect(
      deriveMemberEntitlements(
        {
          subscribed: true,
          status: 'active',
          subscription_tier: 'basic',
          subscription_end: '2027-01-01T00:00:00.000Z',
        },
        { ad_free: true },
        now,
      ).isMember,
    ).toBe(false);
  });

  it('grants member perks from plan entitlements JSON', () => {
    const ent = deriveMemberEntitlements(
      {
        subscribed: true,
        status: 'active',
        subscription_tier: 'basic',
        subscription_end: '2027-12-31T00:00:00.000Z',
        plan_code: 'basic-monthly',
      },
      {
        ad_free: true,
        unlimited_username_change: true,
        friend_limit: 200,
        member_badge: 'basic',
        exclusive_skins: ['tetrio', '3d'],
      },
      now,
    );

    expect(ent.isMember).toBe(true);
    expect(ent.adFree).toBe(true);
    expect(ent.unlimitedUsernameChange).toBe(true);
    expect(ent.friendLimit).toBe(200);
    expect(ent.unlockedSkins).toContain('wood');
    expect(ent.unlockedSkins).toContain('tetrio');
  });

  it('identifies member-exclusive skins', () => {
    expect(isMemberExclusiveSkin('tetrio')).toBe(true);
    expect(isMemberExclusiveSkin('wood')).toBe(false);
    for (const id of MEMBER_EXCLUSIVE_SKIN_IDS) {
      expect(isMemberExclusiveSkin(id)).toBe(true);
    }
  });

  it('isSkinUnlocked respects free list and member entitlements', () => {
    const free = deriveMemberEntitlements(null, null, now);
    expect(isSkinUnlocked('classic', free)).toBe(true);
    expect(isSkinUnlocked('tetrio', free)).toBe(false);

    const member = deriveMemberEntitlements(
      { subscribed: true, status: 'active', subscription_tier: 'basic', subscription_end: null },
      null,
      now,
    );
    expect(isSkinUnlocked('hui', member)).toBe(true);
  });

  it('isSubscriptionEffectivelyActive honors status whitelist', () => {
    expect(
      isSubscriptionEffectivelyActive(
        { subscribed: true, status: 'canceled', subscription_tier: 'basic', subscription_end: null },
        now,
      ),
    ).toBe(false);
    expect(
      isSubscriptionEffectivelyActive(
        { subscribed: true, status: 'trialing', subscription_tier: 'basic', subscription_end: null },
        now,
      ),
    ).toBe(true);
  });
});