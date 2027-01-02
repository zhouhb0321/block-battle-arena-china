import { supabase } from '@/integrations/supabase/client';

export const AD_SLOT_CODES = [
  'lobby_bottom',
  'leaderboard_sidebar',
  'post_match_card',
  'profile_banner',
] as const;

export type AdSlotCode = (typeof AD_SLOT_CODES)[number];

export function isValidAdSlot(slot: string): slot is AdSlotCode {
  return (AD_SLOT_CODES as readonly string[]).includes(slot);
}

/** Strictly allow https:// URLs only (blocks javascript:, data:, http:, etc.). */
export function isSafeHttpsUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Weighted random ad selection by positive `weight` (defaults to 100). */
export function pickWeightedAd<T extends { weight?: number | null }>(
  ads: readonly T[],
  rng: () => number = Math.random,
): T | null {
  if (!ads || ads.length === 0) return null;
  if (ads.length === 1) return ads[0];

  const weights = ads.map((ad) => {
    const w = Number(ad.weight);
    return Number.isFinite(w) && w > 0 ? w : 100;
  });
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  if (totalWeight <= 0) return ads[0];

  const r = Math.min(Math.max(rng(), 0), 0.999999999) * totalWeight;
  let cursor = 0;
  for (let i = 0; i < ads.length; i++) {
    cursor += weights[i];
    if (r < cursor) return ads[i];
  }
  return ads[ads.length - 1];
}

const getUserRegion = (): string => {
  const locale = typeof navigator !== 'undefined' ? navigator.language || 'zh-CN' : 'zh-CN';
  return locale.split('-')[1]?.toUpperCase() || 'CN';
};

const getUserLanguage = (): string => {
  const locale = typeof navigator !== 'undefined' ? navigator.language || 'zh' : 'zh';
  return locale.split('-')[0]?.toLowerCase() || 'zh';
};

const getDeviceType = (): string => {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent;
  if (/tablet|ipad|playbook|silk/i.test(ua)) return 'tablet';
  if (/mobile|iphone|ipod|blackberry|iemobile|opera mini/i.test(ua)) return 'mobile';
  return 'desktop';
};

let fallbackSessionId: string | null = null;

/**
 * Persistent anonymous ad session ID used for server-side short-window deduplication.
 * Works identically for guests and logged-in users without ever sending `guest_...` as a UUID.
 */
export function getAnonymousAdSessionId(): string {
  const key = 'bba_ad_session_id';
  try {
    const existing = localStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const generated = `adsess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, generated);
    return generated;
  } catch {
    if (!fallbackSessionId) {
      fallbackSessionId = `adsess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    }
    return fallbackSessionId;
  }
}

export const trackAdImpression = async (adId: string, slotCode?: AdSlotCode): Promise<void> => {
  try {
    await supabase.rpc('record_ad_event', {
      _ad_id: adId,
      _event_type: 'impression',
      _slot_code: slotCode ?? null,
      _session_id: getAnonymousAdSessionId(),
      _region: getUserRegion(),
      _language: getUserLanguage(),
      _device_type: getDeviceType(),
      _clicked_url: null,
    });
  } catch (err) {
    console.warn('[adAnalytics] record impression failed:', err);
  }
};

export const trackAdClick = async (
  adId: string,
  clickedUrl: string,
  slotCode?: AdSlotCode,
): Promise<void> => {
  try {
    await supabase.rpc('record_ad_event', {
      _ad_id: adId,
      _event_type: 'click',
      _slot_code: slotCode ?? null,
      _session_id: getAnonymousAdSessionId(),
      _region: getUserRegion(),
      _language: getUserLanguage(),
      _device_type: getDeviceType(),
      _clicked_url: isSafeHttpsUrl(clickedUrl) ? clickedUrl : null,
    });
  } catch (err) {
    console.warn('[adAnalytics] record click failed:', err);
  }
};

export const getAdAnalytics = async (
  adId: string,
  startDate: Date,
  endDate: Date,
) => {
  const { data: impressions } = await supabase
    .from('ad_impressions')
    .select('*')
    .eq('ad_id', adId)
    .gte('timestamp', startDate.toISOString())
    .lte('timestamp', endDate.toISOString());

  const { data: clicks } = await supabase
    .from('ad_clicks')
    .select('*')
    .eq('ad_id', adId)
    .gte('timestamp', startDate.toISOString())
    .lte('timestamp', endDate.toISOString());

  return {
    impressions: impressions || [],
    clicks: clicks || [],
    totalImpressions: impressions?.length || 0,
    totalClicks: clicks?.length || 0,
    ctr: impressions?.length ? ((clicks?.length || 0) / impressions.length) * 100 : 0,
  };
};

// Check daily client-side ad frequency cap
export const checkAdFrequency = (adId: string, frequencyCap?: number | null): boolean => {
  if (!frequencyCap || frequencyCap <= 0) return true;
  try {
    const today = new Date().toDateString();
    const key = `ad_freq_${adId}_${today}`;
    const count = parseInt(localStorage.getItem(key) || '0', 10);
    return count < frequencyCap;
  } catch {
    return true;
  }
};

// Record ad view for frequency control
export const recordAdView = (adId: string): void => {
  try {
    const today = new Date().toDateString();
    const key = `ad_freq_${adId}_${today}`;
    const count = parseInt(localStorage.getItem(key) || '0', 10);
    localStorage.setItem(key, String(count + 1));
  } catch {
    // ignore storage quota errors
  }
};

// Clean expired frequency records
export const cleanExpiredFrequencyRecords = (): void => {
  try {
    const today = new Date().toDateString();
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('ad_freq_'));
    keys.forEach((key) => {
      const date = key.split('_').pop();
      if (date !== today) {
        localStorage.removeItem(key);
      }
    });
  } catch {
    // ignore
  }
};
