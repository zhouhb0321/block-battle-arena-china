import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, HttpError, jsonResponse, requireServiceRole } from '../_shared/security.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    requireServiceRole(req);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 403;
    return jsonResponse({ success: false, error: 'Forbidden' }, status);
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { season_id, user_id, won } = await req.json();

    if (typeof season_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(season_id)) {
      return jsonResponse({ success: false, error: 'Invalid season_id' }, 400);
    }
    if (typeof user_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(user_id)) {
      return jsonResponse({ success: false, error: 'Invalid user_id' }, 400);
    }
    if (typeof won !== 'boolean') {
      return jsonResponse({ success: false, error: 'won must be a boolean' }, 400);
    }

    const { data: existing, error: fetchError } = await supabase
      .from('league_rankings')
      .select('*')
      .eq('season_id', season_id)
      .eq('user_id', user_id)
      .maybeSingle();

    if (fetchError) {
      throw fetchError;
    }

    const ranking = existing ?? {
      season_id,
      user_id,
      rating: 1500,
      rank_tier: 'bronze',
      games_played: 0,
      games_won: 0,
      games_lost: 0,
      win_streak: 0,
      best_streak: 0,
    };

    const newGamesPlayed = ranking.games_played + 1;
    const newGamesWon = ranking.games_won + (won ? 1 : 0);
    const newGamesLost = ranking.games_lost + (won ? 0 : 1);

    const newWinStreak = won ? ranking.win_streak + 1 : 0;
    const newBestStreak = Math.max(ranking.best_streak, newWinStreak);

    const K = 32;
    const expectedScore = 1 / (1 + Math.pow(10, (1500 - ranking.rating) / 400));
    const actualScore = won ? 1 : 0;
    const newRating = Math.round(ranking.rating + K * (actualScore - expectedScore));

    let newRankTier = 'bronze';
    if (newRating >= 2000) newRankTier = 'diamond';
    else if (newRating >= 1750) newRankTier = 'platinum';
    else if (newRating >= 1500) newRankTier = 'gold';
    else if (newRating >= 1250) newRankTier = 'silver';

    const { error: updateError } = await supabase.from('league_rankings').upsert({
      season_id,
      user_id,
      rating: newRating,
      rank_tier: newRankTier,
      games_played: newGamesPlayed,
      games_won: newGamesWon,
      games_lost: newGamesLost,
      win_streak: newWinStreak,
      best_streak: newBestStreak,
      updated_at: new Date().toISOString(),
    });

    if (updateError) throw updateError;

    return jsonResponse({
      success: true,
      rating: newRating,
      rank_tier: newRankTier,
    });
  } catch (error) {
    console.error('Error updating league ranking:', error);
    return jsonResponse(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});