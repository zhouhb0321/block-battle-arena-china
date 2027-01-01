import { supabase } from '@/integrations/supabase/client';
import { filterVerifiedReplayRows } from '@/utils/replayIntegrity';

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
 * Rebuild profile counters from replay payloads. Client-reported scores are
 * ignored so a modified local result cannot inflate official totals.
 */
export async function recordSinglePlayerResult(userId: string, _result: SinglePlayerResult): Promise<void> {
  try {
    const { data: rows, error } = await supabase
      .from('compressed_replays')
      .select('id, version, checksum, compressed_actions, final_score, final_lines, duration_seconds, pps, apm, game_mode')
      .eq('user_id', userId)
      .limit(500);
    if (error || !rows) return;

    const verified = await filterVerifiedReplayRows(rows);
    const gamesPlayed = verified.length;
    const gamesWon = verified.filter(row =>
      String(row.game_mode || '').startsWith('sprint') ? Number(row.final_lines || 0) >= 40 : Number(row.final_score || 0) > 0,
    ).length;
    const totalLines = verified.reduce((sum, row) => sum + Number(row.final_lines || 0), 0);
    const totalScore = verified.reduce((sum, row) => sum + Number(row.final_score || 0), 0);
    const bestPps = verified.reduce((best, row) => Math.max(best, Number(row.pps || 0)), 0);
    const bestApm = verified.reduce((best, row) => Math.max(best, Number(row.apm || 0)), 0);

    await supabase
      .from('user_profiles')
      .update({
        games_played: gamesPlayed,
        games_won: gamesWon,
        total_lines: totalLines,
        total_score: totalScore,
        best_pps: bestPps,
        best_apm: bestApm,
      })
      .eq('id', userId);
  } catch (error) {
    console.error('[gameRecords] Failed to persist single-player result:', error);
  }
}
