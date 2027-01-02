import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import {
  type AdSlotCode,
  checkAdFrequency,
  isSafeHttpsUrl,
  isValidAdSlot,
  pickWeightedAd,
  recordAdView,
  trackAdClick,
  trackAdImpression,
} from '@/utils/adAnalytics';
import { cn } from '@/lib/utils';

const ROTATION_INTERVAL_MS = 30_000;

export const AD_SLOT_LAYOUT: Record<
  AdSlotCode,
  { label: string; desktop: { width: number; height: number }; mobile: { width: number; height: number } }
> = {
  lobby_bottom: {
    label: '大厅底部',
    desktop: { width: 728, height: 90 },
    mobile: { width: 320, height: 50 },
  },
  leaderboard_sidebar: {
    label: '排行榜侧栏',
    desktop: { width: 300, height: 250 },
    mobile: { width: 320, height: 100 },
  },
  post_match_card: {
    label: '赛后结算',
    desktop: { width: 320, height: 100 },
    mobile: { width: 280, height: 90 },
  },
  profile_banner: {
    label: '个人中心',
    desktop: { width: 728, height: 90 },
    mobile: { width: 320, height: 50 },
  },
};

export interface PublicAdRow {
  id: string;
  slot_code: string;
  title: string;
  content: string | null;
  image_url: string | null;
  target_url: string | null;
  region: string | null;
  language: string | null;
  weight: number | null;
  frequency_cap: number | null;
}

interface AdSpaceProps {
  slotCode: AdSlotCode;
  className?: string;
}

function getUserLocale(): { region: string; language: string } {
  const locale = navigator.language || 'zh-CN';
  const region = (locale.split('-')[1] || 'CN').toUpperCase();
  const language = (locale.split('-')[0] || 'zh').toLowerCase();
  return { region, language };
}

export function filterAdsForDisplay(
  ads: readonly PublicAdRow[],
  region: string,
  language: string,
): PublicAdRow[] {
  return ads.filter((ad) => {
    const regionMatch = !ad.region || ad.region.toUpperCase() === region;
    const languageMatch = !ad.language || ad.language.toLowerCase() === language;
    const frequencyOk = checkAdFrequency(ad.id, ad.frequency_cap);
    return regionMatch && languageMatch && frequencyOk;
  });
}

function useCompactViewport(): boolean {
  const [compact, setCompact] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 640px)').matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const onChange = () => setCompact(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return compact;
}

const AdSpace: React.FC<AdSpaceProps> = ({ slotCode, className }) => {
  const { user, entitlements } = useAuth();
  const compact = useCompactViewport();
  const layout = AD_SLOT_LAYOUT[slotCode];
  const size = compact ? layout.mobile : layout.desktop;

  const [pool, setPool] = useState<PublicAdRow[]>([]);
  const [activeAd, setActiveAd] = useState<PublicAdRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasTracked, setHasTracked] = useState(false);
  const adRef = useRef<HTMLDivElement>(null);

  const skipAds = entitlements.adFree;

  const pickNext = useCallback((candidates: PublicAdRow[]) => {
    const picked = pickWeightedAd(candidates);
    setActiveAd(picked);
    setHasTracked(false);
  }, []);

  useEffect(() => {
    if (!isValidAdSlot(slotCode) || skipAds) {
      setLoading(false);
      setPool([]);
      setActiveAd(null);
      return;
    }

    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const { region, language } = getUserLocale();
        const { data, error } = await supabase.rpc('get_public_ads', { _slot_code: slotCode });
        if (cancelled) return;
        if (error) {
          console.warn('[AdSpace] get_public_ads failed:', error);
          setPool([]);
          setActiveAd(null);
          return;
        }
        const rows = (data ?? []) as PublicAdRow[];
        const eligible = filterAdsForDisplay(rows, region, language);
        setPool(eligible);
        pickNext(eligible);
      } catch (err) {
        console.warn('[AdSpace] load error:', err);
        if (!cancelled) {
          setPool([]);
          setActiveAd(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [slotCode, skipAds, pickNext]);

  useEffect(() => {
    if (skipAds || pool.length <= 1) return undefined;
    const timer = window.setInterval(() => pickNext(pool), ROTATION_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [pool, skipAds, pickNext]);

  useEffect(() => {
    if (!activeAd || !adRef.current || hasTracked) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
            void trackAdImpression(activeAd.id, slotCode);
            recordAdView(activeAd.id);
            setHasTracked(true);
          }
        });
      },
      { threshold: 0.5 },
    );

    observer.observe(adRef.current);
    return () => observer.disconnect();
  }, [activeAd, hasTracked, slotCode]);

  const handleAdClick = useCallback(async () => {
    if (!activeAd) return;
    const url = activeAd.target_url?.trim() ?? '';
    if (!isSafeHttpsUrl(url)) return;
    await trackAdClick(activeAd.id, url, slotCode);
    window.open(url, '_blank', 'noopener,noreferrer');
  }, [activeAd, slotCode]);

  const adminPlaceholder = useMemo(() => {
    if (!user?.isAdmin) return null;
    return (
      <div
        className={cn(
          'bg-muted/40 border-2 border-dashed border-muted-foreground/25 flex flex-col items-center justify-center p-3 rounded-lg text-center',
          className,
        )}
        style={{ width: size.width, maxWidth: '100%', minHeight: size.height }}
      >
        <span className="text-muted-foreground text-xs font-medium">广告位预留 · {layout.label}</span>
        <span className="text-muted-foreground/70 text-[10px] mt-1">
          {slotCode} · {size.width}×{size.height}
        </span>
      </div>
    );
  }, [user?.isAdmin, className, layout.label, size, slotCode]);

  if (!isValidAdSlot(slotCode) || skipAds) {
    return null;
  }

  if (loading) {
    return null;
  }

  if (!activeAd) {
    return adminPlaceholder;
  }

  const clickEnabled = isSafeHttpsUrl(activeAd.target_url);

  return (
    <div
      ref={adRef}
      className={cn(
        'relative bg-card border border-border rounded-lg shadow-sm overflow-hidden mx-auto w-full transition-shadow hover:shadow-md',
        clickEnabled ? 'cursor-pointer' : 'cursor-default',
        className,
      )}
      style={{ maxWidth: size.width, minHeight: size.height }}
      onClick={() => {
        if (clickEnabled) void handleAdClick();
      }}
      onKeyDown={(e) => {
        if (clickEnabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          void handleAdClick();
        }
      }}
      role={clickEnabled ? 'link' : undefined}
      tabIndex={clickEnabled ? 0 : undefined}
    >
      <AdLabel />
      <AdCardBody ad={activeAd} compact={compact} />
    </div>
  );
};

function AdLabel() {
  return (
    <div className="absolute top-1.5 left-1.5 z-10">
      <span className="bg-muted/90 text-muted-foreground text-[10px] px-1.5 py-0.5 rounded">广告</span>
    </div>
  );
}

function AdCardBody({ ad, compact }: { ad: PublicAdRow; compact: boolean }) {
  return (
    <div className="p-2 sm:p-3 h-full flex flex-col">
      {ad.image_url && (
        <img
          src={ad.image_url}
          alt={ad.title}
          className={cn('w-full object-cover rounded mb-1.5', compact ? 'h-10' : 'h-14 sm:h-16')}
          loading="lazy"
        />
      )}
      <h4 className="font-semibold text-xs sm:text-sm text-foreground line-clamp-1 pr-8">{ad.title}</h4>
      {ad.content && (
        <p className="text-[10px] sm:text-xs text-muted-foreground flex-1 line-clamp-2 mt-0.5">{ad.content}</p>
      )}
    </div>
  );
}

export default AdSpace;