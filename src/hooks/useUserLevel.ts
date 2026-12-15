import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

interface UserLevelInfo {
  level: number;
  currentScore: number;
  nextLevelScore: number;
  progress: number; // 0..1
}

/**
 * Derive a stable level from the user's total score. The formula is a
 * quadratic curve: level N requires 100*N^2 total score, so early levels come
 * quickly and later ones take real effort. Returns null for guests.
 */
export function scoreToLevel(totalScore: number): UserLevelInfo {
  const score = Math.max(0, Math.floor(totalScore || 0));
  let level = 1;
  while (level < 99 && score >= 100 * (level + 1) * (level + 1)) {
    level++;
  }
  const currentLevelScore = 100 * level * level;
  const nextLevelScore = 100 * (level + 1) * (level + 1);
  const progress = Math.min(1, (score - currentLevelScore) / Math.max(1, nextLevelScore - currentLevelScore));
  return { level, currentScore: score, nextLevelScore, progress: Math.max(0, progress) };
}

export const useUserLevel = (userId: string | undefined, isGuest?: boolean): UserLevelInfo | null => {
  const [info, setInfo] = useState<UserLevelInfo | null>(null);

  useEffect(() => {
    if (!userId || isGuest) {
      setInfo(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from('user_profiles')
          .select('total_score')
          .eq('id', userId)
          .maybeSingle();
        if (!cancelled && data) {
          setInfo(scoreToLevel(Number(data.total_score || 0)));
        }
      } catch (error) {
        // Level display must never break the menu.
        console.error('[userLevel] Failed to load level:', error);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, isGuest]);

  return info;
};