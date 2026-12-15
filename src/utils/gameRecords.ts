import { supabase } from '@/integrations/supabase/client';

export interface SinglePlayerResult {
  gameMode: string;
  score: number;
  lines: number;
  level: number;
  durationMs: number;
  pps: number;
  apm: number;
}

/**
 * Persist aggregate single-player stats on the profile row. The per-game
 * replay (if saved) lives in compressed_replays; this keeps the profile
 * counters accurate even for modes/runs whose replay is not retained.
 */
export async function recordSinglePlayerResult(userId: string, result: SinglePlayerResult): Promise<void> {
  try {
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('games_played, games_won, total_lines, total_score, best_pps, best_apm')
      .eq('id', userId)
      .maybeSingle();
    if (!profile) return;

    const won =
      result.gameMode.startsWith('sprint') ? result.lines >= 40 :
      result.gameMode.startsWith('timeAttack') ? result.score > 0 :
      false;

    await supabase
      .from('user_profiles')
      .update({
        games_played: Number(profile.games_played || 0) + 1,
        games_won: Number(profile.games_won || 0) + (won ? 1 : 0),
        total_lines: Number(profile.total_lines || 0) + result.lines,
        total_score: Number(profile.total_score || 0) + result.score,
        best_pps: Math.max(Number(profile.best_pps || 0), result.pps || 0),
        best_apm: Math.max(Number(profile.best_apm || 0), result.apm || 0),
      })
      .eq('id', userId);
  } catch (error) {
    // Stats persistence must never break gameplay.
    console.error('[gameRecords] Failed to persist single-player result:', error);
  }
}