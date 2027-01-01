import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useLanguage } from '@/contexts/LanguageContext';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription } from '@/components/ui/alert';
import RankingSystem, { getRankByPoints } from '@/components/RankingSystem';
import { supabase, supabaseUrl } from '@/integrations/supabase/client';
import RankedDuelGame from '@/components/RankedDuelGame';
import { Trophy, Users, Clock, AlertTriangle, ArrowLeft, Crown } from 'lucide-react';
import { toast } from 'sonner';
import { searchRankedMatchOnExistingBackend } from '@/battle/rankedQueueFallback';

interface RankedMatchmakingSystemProps {
  onStartMatch: () => void;
  onBack: () => void;
}

export interface RankedMatchInfo {
  matchId: string;
  roomId: string;
  seed: string;
  bestOf: number;
  playerSlot: 1 | 2;
  opponentId: string;
  opponentUsername: string;
  opponentRating: number;
  yourRating: number;
}

interface QueueUpdate {
  playersInQueue: number;
  playersInGame: number;
  estimatedWaitSeconds: number;
  ratingRange?: number;
}

interface RecentMatch {
  id: string;
  status: string;
  player1_wins: number;
  player2_wins: number;
  player1_id: string;
  player2_id: string;
  winner_id: string | null;
  finished_at: string | null;
  created_at: string;
  player1_rating: number;
  player2_rating: number;
  opponent_name?: string;
}

const RankedMatchmakingSystem: React.FC<RankedMatchmakingSystemProps> = ({ onStartMatch, onBack }) => {
  const { t } = useLanguage();
  const { user } = useAuth();
  const [isSearching, setIsSearching] = useState(false);
  const [searchTime, setSearchTime] = useState(0);
  const [playerRating, setPlayerRating] = useState(1500);
  const [playerTier, setPlayerTier] = useState('gold');
  const [seasonId, setSeasonId] = useState<string | null>(null);
  const [seasonStats, setSeasonStats] = useState({ played: 0, won: 0, lost: 0, peak: 1500 });
  const [queueStats, setQueueStats] = useState<QueueUpdate>({
    playersInQueue: 0,
    playersInGame: 0,
    estimatedWaitSeconds: 60,
  });
  const [ratingRange, setRatingRange] = useState(100);
  const [matchInfo, setMatchInfo] = useState<RankedMatchInfo | null>(null);
  const [recentMatches, setRecentMatches] = useState<RecentMatch[]>([]);
  const [socketConnected, setSocketConnected] = useState(false);
  const [seriesResult, setSeriesResult] = useState<{ won: boolean; playerWins: number; opponentWins: number } | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const pingRef = useRef<number | null>(null);
  const fallbackAbortRef = useRef<AbortController | null>(null);

  // Load the season + current rating/rank for this player.
  const loadRank = useCallback(async () => {
    if (!user || user.isGuest) return;
    const { data: season } = await supabase
      .from('league_seasons')
      .select('id')
      .eq('status', 'active')
      .maybeSingle();
    if (!season) {
      // No active season: still show the default rating; a season is seeded by
      // the league migrations on a fresh database.
      return;
    }
    setSeasonId(season.id);
    const { data: ranking } = await supabase
      .from('league_rankings')
      .select('rating, elo_rating, rank_tier, games_played, games_won, games_lost, peak_rating')
      .eq('season_id', season.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (ranking) {
      const rating = Number(ranking.rating ?? ranking.elo_rating ?? 1500);
      setPlayerRating(rating);
      setPlayerTier(ranking.rank_tier || 'gold');
      setSeasonStats({
        played: Number(ranking.games_played || 0),
        won: Number(ranking.games_won || 0),
        lost: Number(ranking.games_lost || 0),
        peak: Number(ranking.peak_rating || rating),
      });
    }
  }, [user]);

  const loadRecentMatches = useCallback(async () => {
    if (!user || user.isGuest) return;
    const { data: matches } = await supabase
      .from('ranked_matches')
      .select('id, status, player1_wins, player2_wins, player1_id, player2_id, winner_id, finished_at, created_at, player1_rating, player2_rating')
      .or(`player1_id.eq.${user.id},player2_id.eq.${user.id}`)
      .eq('status', 'finished')
      .order('finished_at', { ascending: false })
      .limit(10);
    if (!matches) return;
    const opponentIds = matches.map(m => m.player1_id === user.id ? m.player2_id : m.player1_id);
    const { data: profiles } = await supabase
      .from('user_profiles')
      .select('id, username')
      .in('id', opponentIds);
    const nameMap = new Map((profiles || []).map(p => [p.id, p.username]));
    setRecentMatches(matches.map(m => ({
      ...m,
      opponent_name: nameMap.get(m.player1_id === user.id ? m.player2_id : m.player1_id) || 'Player',
    })));
  }, [user]);

  useEffect(() => {
    void loadRank();
    void loadRecentMatches();
  }, [loadRank, loadRecentMatches]);

  // Search timer
  useEffect(() => {
    if (!isSearching) return;
    const interval = setInterval(() => setSearchTime(prev => prev + 1), 1000);
    return () => clearInterval(interval);
  }, [isSearching]);

  const closeQueueSocket = useCallback(() => {
    if (pingRef.current) { window.clearInterval(pingRef.current); pingRef.current = null; }
    if (socketRef.current) {
      try { socketRef.current.close(); } catch { /* ignore */ }
      socketRef.current = null;
    }
    if (fallbackAbortRef.current) {
      fallbackAbortRef.current.abort();
      fallbackAbortRef.current = null;
    }
    setSocketConnected(false);
  }, []);

  useEffect(() => () => closeQueueSocket(), [closeQueueSocket]);

  const handleStartSearch = async () => {
    if (!user || user.isGuest || isSearching) return;
    if (!seasonId) {
      toast.error(t('ranked.noSeason') || '当前没有可用的排位赛季');
      return;
    }
    if (user.isGuest) return;
    setIsSearching(true);
    setSearchTime(0);
    setSeriesResult(null);

    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) {
      setIsSearching(false);
      toast.error(t('auth.sessionExpired') || '登录状态已过期，请重新登录');
      return;
    }

    const startFallbackQueue = async () => {
      if (fallbackAbortRef.current) return;
      const controller = new AbortController();
      fallbackAbortRef.current = controller;
      setSocketConnected(true);
      try {
        const match = await searchRankedMatchOnExistingBackend({
          user: { id: user.id, username: user.username },
          rating: playerRating,
          seasonId,
          signal: controller.signal,
          onQueueUpdate: (playersInQueue) => {
            setQueueStats(prev => ({ ...prev, playersInQueue }));
          },
        });
        setIsSearching(false);
        setMatchInfo(match);
        closeQueueSocket();
        onStartMatch();
      } catch (fallbackError) {
        if ((fallbackError as DOMException)?.name === 'AbortError') return;
        console.error('Ranked fallback queue failed:', fallbackError);
        toast.error(fallbackError instanceof Error ? fallbackError.message : '排位匹配失败，请重试');
        setIsSearching(false);
        closeQueueSocket();
      }
    };

    const wsBase = supabaseUrl.replace(/^http/, 'ws');
    const socket = new WebSocket(`${wsBase}/functions/v1/ranked-matchmaking`);
    socketRef.current = socket;
    let opened = false;
    let queueJoined = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!opened) {
        try { socket.close(); } catch { /* ignore */ }
        void startFallbackQueue();
      }
    }, 2500);

    const beginQueueAfterAuth = () => {
      if (queueJoined) return;
      queueJoined = true;
      opened = true;
      window.clearTimeout(fallbackTimer);
      setSocketConnected(true);
      socket.send(JSON.stringify({ type: 'join_queue' }));
      pingRef.current = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping', pingId: `ping_${Date.now()}` }));
        }
      }, 3000);
    };

    socket.onopen = () => {
      socket.send(JSON.stringify({ type: 'auth', access_token: token }));
    };

    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.type === 'auth_ok' || message.type === 'connected') {
          beginQueueAfterAuth();
        }
        switch (message.type) {
          case 'queue_update':
            setQueueStats({
              playersInQueue: Number(message.playersInQueue || 0),
              playersInGame: Number(message.playersInGame || 0),
              estimatedWaitSeconds: Number(message.estimatedWaitSeconds || 60),
            });
            if (message.ratingRange) setRatingRange(Number(message.ratingRange));
            break;
          case 'match_found':
            setIsSearching(false);
            setMatchInfo({
              matchId: message.matchId,
              roomId: message.roomId,
              seed: message.seed,
              bestOf: Number(message.bestOf) || 5,
              playerSlot: Number(message.playerSlot) === 2 ? 2 : 1,
              opponentId: message.opponent?.id || '',
              opponentUsername: message.opponent?.username || 'Opponent',
              opponentRating: Number(message.opponent?.rating) || 1500,
              yourRating: Number(message.you?.rating) || playerRating,
            });
            // The queue socket has done its job; the game view owns the room WS.
            closeQueueSocket();
            onStartMatch();
            break;
          case 'queue_error':
            toast.error(message.message || '匹配失败，请重试');
            setIsSearching(false);
            closeQueueSocket();
            break;
          case 'error':
            toast.error(message.message || '排位服务错误');
            break;
        }
      } catch (err) {
        console.error('Ranked queue message parse failed:', err);
      }
    };

    socket.onclose = () => {
      window.clearTimeout(fallbackTimer);
      if (!opened && !fallbackAbortRef.current) {
        void startFallbackQueue();
        return;
      }
      if (!fallbackAbortRef.current) {
        setSocketConnected(false);
        setIsSearching(false);
      }
    };
    socket.onerror = () => {
      setSocketConnected(false);
    };
  };

  const handleCancelSearch = () => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: 'leave_queue' }));
    }
    closeQueueSocket();
    setIsSearching(false);
    setSearchTime(0);
  };

  const handleMatchComplete = useCallback(async (result: { won: boolean; playerWins: number; opponentWins: number }) => {
    setMatchInfo(null);
    setSeriesResult(result);
    await loadRank();
    await loadRecentMatches();
  }, [loadRank, loadRecentMatches]);

  const currentRank = getRankByPoints(playerRating);
  const winRate = seasonStats.played > 0
    ? Math.round((seasonStats.won / seasonStats.played) * 100)
    : null;

  if (matchInfo) {
    return (
      <RankedDuelGame
        matchInfo={matchInfo}
        onComplete={handleMatchComplete}
        onExit={() => {
          setMatchInfo(null);
          void loadRank();
          void loadRecentMatches();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-900 via-red-900 to-black p-4">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center mb-8">
          <Button variant="ghost" onClick={onBack} className="mr-4 text-white hover:bg-white/10">
            <ArrowLeft className="w-4 h-4 mr-2" />
            {t('common.back')}
          </Button>
          <div className="text-center flex-1">
            <h1 className="text-4xl font-bold text-white mb-2">{t('ranked.title')}</h1>
            <p className="text-xl text-gray-300">{t('ranked.description')}</p>
          </div>
        </div>

        {seriesResult && (
          <Alert className="mb-6 bg-gray-900/70 border-gray-700 text-white">
            <Trophy className="h-4 w-4" />
            <AlertDescription>
              {seriesResult.won ? t('ranked.victory') : t('ranked.defeat')} · {seriesResult.playerWins} - {seriesResult.opponentWins}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-1">
            <RankingSystem playerPoints={playerRating} className="mb-6" />

            <Card className="bg-gray-900/50 border-gray-700">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-white">
                  <Trophy className="w-5 h-5" />
                  {t('ranked.season_stats')}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex justify-between">
                  <span className="text-gray-400">{t('ranked.rank')}</span>
                  <span className="font-semibold text-white">{playerTier || currentRank.tier}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">{t('ranked.games_played')}</span>
                  <span className="font-semibold text-white">{seasonStats.played}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">{t('ranked.win_rate')}</span>
                  <span className="font-semibold text-white">{winRate === null ? '--' : `${winRate}%`}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Peak Rating</span>
                  <span className="font-semibold text-white">{seasonStats.peak}</span>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="lg:col-span-2">
            <Alert className="mb-6 bg-red-900/20 border-red-500 text-red-200">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="font-semibold text-lg">
                {t('ranked.leaving_penalty')}
              </AlertDescription>
            </Alert>

            <Card className="mb-6 bg-gray-900/50 border-gray-700">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-white">
                  <Users className="w-5 h-5" />
                  TETRA LEAGUE
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!isSearching ? (
                  <div className="text-center py-8">
                    <div className="grid grid-cols-2 gap-4 mb-8">
                      <div className="text-center">
                        <div className="text-3xl font-bold text-red-400">{queueStats.playersInQueue}</div>
                        <div className="text-sm text-gray-400">{t('ranked.queue_info')}</div>
                      </div>
                      <div className="text-center">
                        <div className="text-3xl font-bold text-blue-400">{queueStats.playersInGame}</div>
                        <div className="text-sm text-gray-400">{t('ranked.in_game')}</div>
                      </div>
                    </div>

                    <div className="mb-6">
                      <div className="text-lg text-gray-300 mb-2">{t('ranked.estimated_time')}</div>
                      <div className="text-2xl font-bold text-white">{queueStats.estimatedWaitSeconds}s</div>
                    </div>

                    <div className="flex items-center justify-center gap-2 mb-8">
                      <Badge className="bg-red-600 hover:bg-red-700 text-white text-lg px-4 py-2">
                        {currentRank.tier}
                      </Badge>
                      <span className="text-gray-400">±{ratingRange}</span>
                    </div>

                    <Button
                      onClick={handleStartSearch}
                      className="bg-red-600 hover:bg-red-700 text-white px-12 py-4 text-xl font-bold"
                      disabled={!user || user.isGuest}
                      size="lg"
                    >
                      {t('ranked.enter_matchmaking')}
                    </Button>

                    {(!user || user.isGuest) && (
                      <p className="text-sm text-gray-500 mt-4">{t('ranked.need_login')}</p>
                    )}
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <div className="w-24 h-24 mx-auto mb-6 bg-red-600 rounded-full flex items-center justify-center animate-pulse">
                      <Clock className="w-12 h-12 text-white" />
                    </div>
                    <h3 className="text-2xl font-bold mb-4 text-white">{t('ranked.finding_match')}</h3>

                    <div className="mb-4 text-sm text-gray-300">
                      {t('ranked.search_range')}: {playerRating} ± {ratingRange}
                    </div>

                    <div className="mb-6">
                      <div className="text-4xl font-mono font-bold text-red-400 mb-2">
                        {Math.floor(searchTime / 60)}:{(searchTime % 60).toString().padStart(2, '0')}
                      </div>
                      <Progress
                        value={Math.min(100, (searchTime / Math.max(1, queueStats.estimatedWaitSeconds)) * 100)}
                        className="mb-4 bg-gray-700"
                      />
                      {!socketConnected && (
                        <p className="text-sm text-amber-400">连接已断开，等待重连或取消匹配</p>
                      )}
                    </div>

                    <Button
                      onClick={handleCancelSearch}
                      variant="outline"
                      className="border-red-500 text-red-400 hover:bg-red-500 hover:text-white"
                    >
                      {t('ranked.cancel_search')}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="bg-gray-900/50 border-gray-700">
              <CardHeader>
                <CardTitle className="text-white">{t('ranked.recent_matches')}</CardTitle>
              </CardHeader>
              <CardContent>
                {recentMatches.length === 0 ? (
                  <div className="text-center py-6 text-gray-500"><p>{t('ranked.no_recent')}</p></div>
                ) : (
                  <div className="space-y-2">
                    {recentMatches.map(match => {
                      const myWins = match.player1_id === user?.id ? match.player1_wins : match.player2_wins;
                      const theirWins = match.player1_id === user?.id ? match.player2_wins : match.player1_wins;
                      const won = match.winner_id === user?.id;
                      return (
                        <div key={match.id} className="flex justify-between items-center p-3 rounded bg-black/20 text-sm">
                          <span className="text-gray-300">vs {match.opponent_name}</span>
                          <span className={won ? 'text-green-400' : 'text-red-400'}>{myWins} - {theirWins}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
};

export default RankedMatchmakingSystem;
