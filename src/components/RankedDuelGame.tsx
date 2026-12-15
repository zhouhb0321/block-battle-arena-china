import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Trophy } from 'lucide-react';
import BattleGameView from '@/components/battle/BattleGameView';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { RankedMatchInfo } from '@/components/RankedMatchmakingSystem';

interface RankedDuelGameProps {
  matchInfo: RankedMatchInfo;
  onComplete: (result: { won: boolean; playerWins: number; opponentWins: number }) => void;
  onExit: () => void;
}

interface SeriesResult {
  won: boolean;
  playerWins: number;
  opponentWins: number;
  ratingBefore: number;
  ratingAfter: number;
  opponentName: string;
}

const RankedDuelGame: React.FC<RankedDuelGameProps> = ({ matchInfo, onComplete, onExit }) => {
  const { user } = useAuth();
  const [result, setResult] = useState<SeriesResult | null>(null);
  const [rankLoaded, setRankLoaded] = useState(false);

  const handleMatchEnded = useCallback(async (winnerId: string | null, finalScores: Record<string, number>) => {
    const wrapped = { won: winnerId === user?.id, playerWins: 0, opponentWins: 0 };
    try {
      // Fetch the finished match row for the final series score (server-written).
      const { data: match } = await supabase
        .from('ranked_matches')
        .select('*')
        .eq('id', matchInfo.matchId)
        .maybeSingle();
      if (match) {
        wrapped.playerWins = match.player1_id === user?.id ? match.player1_wins : match.player2_wins;
        wrapped.opponentWins = match.player1_id === user?.id ? match.player2_wins : match.player1_wins;
      }
      // The rating update runs right after the series ends on the server; poll
      // briefly for the post-match value.
      let ratingAfter = matchInfo.yourRating;
      for (let attempt = 0; attempt < 4; attempt++) {
        const { data: season } = await supabase
          .from('league_seasons')
          .select('id')
          .eq('status', 'active')
          .maybeSingle();
        if (season) {
          const { data: ranking } = await supabase
            .from('league_rankings')
            .select('rating, elo_rating')
            .eq('season_id', season.id)
            .eq('user_id', user?.id)
            .maybeSingle();
          if (ranking) {
            ratingAfter = Number(ranking.rating ?? ranking.elo_rating ?? ratingAfter);
            if (ratingAfter !== matchInfo.yourRating) break;
          }
        }
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      setResult({
        won: wrapped.won,
        playerWins: wrapped.playerWins,
        opponentWins: wrapped.opponentWins,
        ratingBefore: matchInfo.yourRating,
        ratingAfter: Math.round(ratingAfter),
        opponentName: matchInfo.opponentUsername,
      });
      setRankLoaded(true);
      onComplete(wrapped);
    } catch (err) {
      console.error('Failed to load ranked series result:', err);
      setResult({
        won: wrapped.won,
        playerWins: wrapped.playerWins,
        opponentWins: wrapped.opponentWins,
        ratingBefore: matchInfo.yourRating,
        ratingAfter: matchInfo.yourRating,
        opponentName: matchInfo.opponentUsername,
      });
      onComplete(wrapped);
    }
  }, [matchInfo, onComplete, user?.id]);

  // Reset the result if the component is reused for a new match.
  useEffect(() => {
    setResult(null);
  }, [matchInfo.matchId]);

  if (result) {
    const delta = result.ratingAfter - result.ratingBefore;
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="p-8 text-center max-w-lg w-full">
          <Trophy className={`w-16 h-16 mx-auto mb-4 ${result.won ? 'text-yellow-500' : 'text-muted-foreground'}`} />
          <h2 className="text-3xl font-bold mb-2">{result.won ? 'Victory' : 'Defeat'}</h2>
          <p className="text-muted-foreground mb-4">
            vs {result.opponentName} · {result.playerWins} - {result.opponentWins}
          </p>
          <Badge variant={delta >= 0 ? 'default' : 'destructive'} className="text-lg mb-6">
            {result.ratingBefore} → {result.ratingAfter} ({delta >= 0 ? '+' : ''}{delta})
          </Badge>
          <div className="flex gap-3 justify-center">
            <Button onClick={onExit}>
              <ArrowLeft className="w-4 h-4 mr-2" />
              返回排位大厅
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <BattleGameView roomId={matchInfo.roomId} onExit={onExit} onMatchEnded={handleMatchEnded} />
    </div>
  );
};

export default RankedDuelGame;