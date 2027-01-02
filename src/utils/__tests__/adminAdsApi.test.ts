import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: {
      invoke: invokeMock,
    },
  },
}));

import {
  createAdvertisement,
  getAdAnalyticsReport,
  getAdminAdsPermissions,
  pauseAdvertiserAds,
  reviewAdvertiser,
  updateAdSlot,
} from '../adminAdsApi';

describe('adminAdsApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('invokes admin-ads with expected action payloads', async () => {
    invokeMock.mockResolvedValueOnce({
      data: { roles: ['ad_manager'], canRead: true, canManage: true, canManageSettlements: true },
      error: null,
    });
    const perms = await getAdminAdsPermissions();
    expect(invokeMock).toHaveBeenCalledWith('admin-ads', { body: { action: 'get_permissions' } });
    expect(perms.canManage).toBe(true);

    invokeMock.mockResolvedValueOnce({
      data: { advertiser: { id: 'adv-1' }, paused_ads_count: 3, paused_ad_ids: ['a', 'b', 'c'] },
      error: null,
    });
    const reviewRes = await reviewAdvertiser({
      id: 'adv-1',
      review_status: 'suspended',
      review_notes: '资质过期',
    });
    expect(invokeMock).toHaveBeenCalledWith('admin-ads', {
      body: {
        action: 'review_advertiser',
        id: 'adv-1',
        review_status: 'suspended',
        review_notes: '资质过期',
      },
    });
    expect(reviewRes.paused_ads_count).toBe(3);

    invokeMock.mockResolvedValueOnce({
      data: { advertiser_id: 'adv-1', paused_ads_count: 2, paused_ad_ids: ['a', 'b'] },
      error: null,
    });
    const pauseRes = await pauseAdvertiserAds('adv-1');
    expect(pauseRes.paused_ads_count).toBe(2);

    invokeMock.mockResolvedValueOnce({
      data: { slot: { code: 'lobby_bottom', is_active: false } },
      error: null,
    });
    await updateAdSlot({ code: 'lobby_bottom', is_active: false, rotation_mode: 'weighted' });
    expect(invokeMock).toHaveBeenLastCalledWith('admin-ads', {
      body: {
        action: 'update_slot',
        code: 'lobby_bottom',
        is_active: false,
        rotation_mode: 'weighted',
      },
    });
  });

  it('extracts JSON error messages returned by Edge Function responses', async () => {
    invokeMock.mockResolvedValueOnce({
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: new Response(JSON.stringify({ error: '禁止创建或启用 popup 弹窗广告位' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      },
    });

    await expect(
      createAdvertisement({
        title: 'Test',
        content: 'Body',
        slot_code: 'lobby_bottom',
      }),
    ).rejects.toThrow('禁止创建或启用 popup 弹窗广告位');
  });

  it('forwards multi-scope analytics filters cleanly', async () => {
    invokeMock.mockResolvedValueOnce({
      data: {
        scope: 'slot',
        start_date: '2027-01-01',
        end_date: '2027-01-02',
        summary: {
          totalImpressions: 100,
          totalClicks: 5,
          ctr: 5,
          totalAdsCount: 2,
          activeAdsCount: 1,
          lifetimeImpressions: 500,
          lifetimeClicks: 20,
        },
        timeSeries: [],
        deviceBreakdown: [],
        regionBreakdown: [],
        slotBreakdown: [],
        adBreakdown: [],
      },
      error: null,
    });

    const report = await getAdAnalyticsReport({
      scope: 'slot',
      slot_code: 'post_match_card',
      start_date: '2027-01-01',
      end_date: '2027-01-02',
    });

    expect(invokeMock).toHaveBeenCalledWith('admin-ads', {
      body: {
        action: 'get_analytics',
        scope: 'slot',
        slot_code: 'post_match_card',
        start_date: '2027-01-01',
        end_date: '2027-01-02',
      },
    });
    expect(report.summary.ctr).toBe(5);
  });
});
