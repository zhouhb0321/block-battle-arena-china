import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { useBattleWebSocket, BattleWebSocketMessage } from '@/hooks/useBattleWebSocket';
import { useGameLogic } from '@/hooks/useGameLogic';
import { useKeyboardControls } from '@/hooks/useKeyboardControls';
import { useUserSettings } from '@/hooks/useUserSettings';
import { calculateAttack } from '@/utils/garbageSystem';
import { cancelAttack } from '@/battle/formats';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Eye, Trophy, Zap } from 'lucide-react';
import { toast } from 'sonner';
import TetrioBattleLayout from '@/components/game/TetrioBattleLayout';
import UnifiedBattleLayout, { BattlePlayerState } from '@/components/game/UnifiedBattleLayout';
import GameMusicManager from '@/components/GameMusicManager';
import type { GameState, GameMode } from '@/utils/gameTypes';

interface BattleGameViewProps {
  roomId: string;
  onExit: () => void;
  /** Called once when the server reports the series result. */
  onMatchEnded?: (winnerId: string | null, finalScores: Record<string, number>) => void;
}

interface RoundResult {
  winnerId: string;
  scores: Record<string, number>;
  currentMatch: number;
}

interface OpponentPlayer {
  id: string;
  username: string;
  state: GameState;
  alive: boolean;
}

export interface RoomCustomSettings {
  garbage_multiplier?: number;
  time_limit?: number | null;
  allow_hold?: boolean;
  starting_level?: number;
  gravity_level?: number;
  attack_multiplier?: number;
  team_mode?: boolean;
  team_size?: number;
}

// The game mode is derived from the room settings so custom rules apply to
// the local engine (hold, gravity, starting level, time limit).
const buildGameMode = (custom: RoomCustomSettings): GameMode => {
  const timeLimit = Number(custom.time_limit);
  const isTimeAttack = Number.isFinite(timeLimit) && timeLimit > 0;
  return {
    id: 'battle',
    displayName: 'Battle',
    description: 'Multiplayer battle',
    isTimeAttack,
    timeLimit: isTimeAttack ? timeLimit : undefined,
  };
};

const emptyOpponentState = (): GameState => ({
  board: Array(23).fill(null).map(() => Array(10).fill(0)),
  currentPiece: null,
  ghostPiece: null,
  nextPieces: [],
  holdPiece: null,
  canHold: true,
  isHolding: false,
  score: 0,
  lines: 0,
  level: 1,
  pps: 0,
  apm: 0,
  pieces: 0,
  attack: 0,
  combo: 0,
  b2b: 0,
  paused: false,
  gameOver: false,
  startTime: Date.now(),
  endTime: null,
  clearingLines: [],
  achievements: [],
});

const toBattlePlayerState = (
  id: string,
  username: string,
  state: GameState,
  matchWins: number,
  alive = true,
): BattlePlayerState => ({
  id,
  username,
  board: state.board,
  currentPiece: state.currentPiece,
  ghostPiece: state.ghostPiece,
  holdPiece: state.holdPiece,
  nextPieces: state.nextPieces,
  canHold: state.canHold,
  score: state.score,
  lines: state.lines,
  level: state.level,
  pps: state.pps,
  apm: state.apm,
  combo: state.combo,
  b2b: state.b2b,
  attack: state.attack,
  pieces: state.pieces,
  time: 0,
  alive: alive && !state.gameOver,
  garbageQueued: 0,
  matchWins,
});

const BattleGameView: React.FC<BattleGameViewProps> = ({ roomId, onExit, onMatchEnded }) => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { settings } = useUserSettings();
  const { connect, disconnect, sendMessage, lastMessage, isConnected, requestStateSync } = useBattleWebSocket();

  const [customSettings, setCustomSettings] = useState<RoomCustomSettings>({});
  const [phase, setPhase] = useState<'waiting' | 'countdown' | 'playing' | 'paused' | 'round_over' | 'finished'>('waiting');
  const [countdown, setCountdown] = useState<number | null>(null);
  const [matchScores, setMatchScores] = useState<Record<string, number>>({});
  const [currentMatch, setCurrentMatch] = useState(1);
  const [matchResult, setMatchResult] = useState<RoundResult | null>(null);
  const [gameOver, setGameOver] = useState(false);
  const [finalWinner, setFinalWinner] = useState<string | null>(null);
  const [pendingGarbage, setPendingGarbage] = useState(0);
  const [opponentUsername, setOpponentUsername] = useState('Opponent');
  const [isHost, setIsHost] = useState(false);
  const [roomMode, setRoomMode] = useState<string>('versus');
  const [opponents, setOpponents] = useState<Record<string, OpponentPlayer>>({});
  const [spectatorCount, setSpectatorCount] = useState(0);
  const [opponentState, setOpponentState] = useState<GameState>(emptyOpponentState);

  const roundActiveRef = useRef(false);
  const gameOverSentRef = useRef(false);
  const pendingGarbageRef = useRef(0);
  const attackSentRef = useRef(0);
  // useState/useCallback objects change on every render; without this guard a
  // single broadcast message would be replayed for every re-render.
  const lastHandledMessageRef = useRef<BattleWebSocketMessage | null>(null);
  const customSettingsRef = useRef<RoomCustomSettings>({});
  const matchScoresRef = useRef<Record<string, number>>({});
  customSettingsRef.current = customSettings;
  matchScoresRef.current = matchScores;

  const gameMode = useMemo(() => buildGameMode(customSettings), [customSettings]);

  // Local game logic configured with the room's custom rules.
  const gameLogic = useGameLogic({
    gameMode,
    startingLevel: Math.max(1, Number(customSettings.starting_level) || 1),
    allowHold: customSettings.allow_hold !== false,
    gravityLevel: Math.max(1, Number(customSettings.gravity_level) || 1),
    onAttack: (attackData) => {
      if (!roundActiveRef.current) return;
      const multiplier = Number(customSettingsRef.current.attack_multiplier) || 1;
      const attackLines = Math.floor(
        calculateAttack(
          attackData.linesCleared,
          attackData.isTSpin,
          attackData.isB2B,
          attackData.combo
        ) * multiplier
      );
      if (attackLines > 0) {
        const cancelled = cancelAttack(pendingGarbageRef.current, attackLines);
        pendingGarbageRef.current = cancelled.pending;
        setPendingGarbage(cancelled.pending);
        if (cancelled.send > 0 && isConnected) {
          attackSentRef.current += cancelled.send;
          sendMessage({ type: 'attack', data: { lines: cancelled.send, attackType: 'line_clear' } });
          toast.success(`${t('battle.attack_sent')} ${cancelled.send} ${t('battle.lines_attack')}!`, { duration: 1500 });
        }
      }
    }
  });

  // Keyboard controls - active only during gameplay
  useKeyboardControls({
    gameSettings: settings,
    gameOver: gameLogic.gameOver,
    paused: gameLogic.isPaused || phase !== 'playing',
    onMoveLeft: () => gameLogic.movePiece(-1, 0),
    onMoveRight: () => gameLogic.movePiece(1, 0),
    onSoftDrop: () => gameLogic.movePiece(0, 1),
    onHardDrop: gameLogic.hardDrop,
    onRotateClockwise: gameLogic.rotatePieceClockwise,
    onRotateCounterclockwise: gameLogic.rotatePieceCounterclockwise,
    onRotate180: gameLogic.rotatePiece180,
    onHold: gameLogic.holdCurrentPiece,
    onPause: () => { if (isHost) sendMessage({ type: 'pause_game' }); },
    onInstantSoftDrop: gameLogic.instantSoftDrop
  });

  const playerState: GameState = {
    board: gameLogic.board,
    currentPiece: gameLogic.currentPiece,
    ghostPiece: gameLogic.ghostPiece,
    nextPieces: gameLogic.nextPieces,
    holdPiece: gameLogic.holdPiece,
    canHold: gameLogic.canHold,
    isHolding: false,
    score: gameLogic.score,
    lines: gameLogic.lines,
    level: gameLogic.level,
    pps: gameLogic.pps,
    apm: gameLogic.apm,
    pieces: 0,
    attack: 0,
    combo: gameLogic.comboCount,
    b2b: typeof gameLogic.isB2B === 'number' ? gameLogic.isB2B : 0,
    paused: gameLogic.isPaused,
    gameOver: gameLogic.gameOver,
    startTime: Date.now(),
    endTime: null,
    clearingLines: [],
    achievements: []
  };

  // Load the room's custom rules before connecting so both players use them.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('battle_rooms')
        .select('custom_settings, created_by, mode, max_players, team_mode, team_size, status')
        .eq('id', roomId)
        .maybeSingle();
      if (cancelled || !data) return;
      setCustomSettings((data.custom_settings as RoomCustomSettings) || {});
      setIsHost(data.created_by === user?.id);
      setRoomMode(data.mode || 'versus');
    })();
    return () => { cancelled = true; };
  }, [roomId, user?.id]);

  // Connect WebSocket
  useEffect(() => {
    if (user && roomId) {
      void connect(roomId);
    }
    return () => { disconnect(); };
  }, [user, roomId, connect, disconnect]);

  // Re-request state after reconnect so a dropped connection resyncs.
  useEffect(() => {
    if (isConnected) requestStateSync();
  }, [isConnected, requestStateSync]);

  // Apply the countdown and round lifecycle from server broadcast messages.
  const beginRound = useCallback((seed: string | undefined, round: number) => {
    roundActiveRef.current = true;
    gameOverSentRef.current = false;
    setMatchResult(null);
    setGameOver(false);
    setFinalWinner(null);
    setPendingGarbage(0);
    pendingGarbageRef.current = 0;
    attackSentRef.current = 0;
    setCurrentMatch(round || 1);
    // Start the round paused: the server controls when play begins, and the
    // round clock only starts on the transition to 'playing'.
    gameLogic.startGame(seed, { skipCountdown: true, startPaused: true });
  }, [gameLogic]);

  const startServerCountdown = useCallback((endsAt?: number) => {
    setPhase('countdown');
    const tick = () => {
      const remaining = endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : 0;
      setCountdown(remaining);
      if (remaining > 0) {
        window.setTimeout(tick, 250);
      }
    };
    tick();
  }, []);

  // Handle WebSocket messages (single source of truth for round lifecycle).
  useEffect(() => {
    if (!lastMessage) return;
    if (lastHandledMessageRef.current === lastMessage) return;
    lastHandledMessageRef.current = lastMessage;
    const msg = lastMessage as BattleWebSocketMessage;

    switch (msg.type) {
      case 'sync_state': {
        if (msg.customSettings) setCustomSettings(msg.customSettings as RoomCustomSettings);
        if (msg.hostId) setIsHost(msg.hostId === user?.id);
        if (msg.scores) setMatchScores(msg.scores);
        if (msg.round) setCurrentMatch(msg.round);
        if (msg.phase) setPhase(msg.phase);
        if (msg.mode) setRoomMode(msg.mode);
        if (typeof (msg as any).spectatorCount === 'number') setSpectatorCount((msg as any).spectatorCount);
        const syncGameState = (msg as any).gameState;
        if (syncGameState && typeof syncGameState === 'object') {
          setOpponents(prev => {
            const next = { ...prev };
            for (const [id, state] of Object.entries(syncGameState as Record<string, any>)) {
              if (id === user?.id) continue;
              const existing = next[id];
              next[id] = {
                id,
                username: existing?.username || state?.username || 'Player',
                alive: state?.alive !== false,
                state: {
                  ...(existing?.state || emptyOpponentState()),
                  score: Number(state?.score ?? existing?.state.score ?? 0),
                  lines: Number(state?.lines ?? existing?.state.lines ?? 0),
                  level: Number(state?.level ?? existing?.state.level ?? 1),
                  apm: Number(state?.apm ?? existing?.state.apm ?? 0),
                  pps: Number(state?.pps ?? existing?.state.pps ?? 0),
                  board: state?.board || existing?.state.board || Array(23).fill(null).map(() => Array(10).fill(0)),
                },
              };
            }
            return next;
          });
        }
        // The player may have connected after the round already started (for
        // example after the lobby navigated to this view); rebuild the round
        // from the authoritative state and sync to the server clock.
        if ((msg.phase === 'countdown' || msg.phase === 'playing') && (msg.round || 0) > 0) {
          if (!roundActiveRef.current) {
            beginRound(msg.seed, msg.round || 1);
            if (msg.phase === 'countdown') {
              startServerCountdown(msg.countdownEndsAt);
            } else {
              setCountdown(null);
              roundActiveRef.current = true;
              gameLogic.resumeGame();
            }
          }
        } else if (msg.phase === 'paused') {
          gameLogic.pauseGame();
        }
        break;
      }
      case 'game_start': {
        if (msg.customSettings) setCustomSettings(msg.customSettings as RoomCustomSettings);
        if (msg.scores) setMatchScores(msg.scores);
        roundActiveRef.current = false;
        beginRound(msg.seed, msg.round || msg.currentMatch || 1);
        // startGame resets countdown internally to playing; keep the UI in
        // countdown until the server says 'playing'.
        setPhase('countdown');
        startServerCountdown(msg.countdownEndsAt);
        break;
      }
      case 'phase_change': {
        if (msg.phase) setPhase(msg.phase);
        if (msg.phase === 'playing') {
          setCountdown(null);
          roundActiveRef.current = true;
        }
        if (msg.phase === 'paused') gameLogic.pauseGame();
        if (msg.phase === 'playing' && gameLogic.isPaused) gameLogic.resumeGame();
        break;
      }
      case 'opponent_state_update':
        if (msg.userId !== user?.id && msg.data) {
          setOpponentUsername(msg.data?.username || 'Opponent');
          const opponentId = msg.userId || 'opponent';
          setOpponents(prev => {
            const existing = prev[opponentId];
            return {
              ...prev,
              [opponentId]: {
                id: opponentId,
                username: msg.data?.username || existing?.username || 'Player',
                alive: msg.data?.alive !== false,
                state: {
                  ...(existing?.state || emptyOpponentState()),
                  score: Number(msg.data?.score ?? 0),
                  lines: Number(msg.data?.lines ?? 0),
                  level: Number(msg.data?.level ?? 1),
                  apm: Number(msg.data?.apm ?? 0),
                  pps: Number(msg.data?.pps ?? 0),
                  board: msg.data?.board || existing?.state.board || emptyOpponentState().board,
                  combo: Number(msg.data?.combo ?? 0),
                  b2b: Number(msg.data?.b2b ?? 0),
                  gameOver: msg.data?.alive === false,
                },
              },
            };
          });
          setOpponentState(prev => ({
            ...prev,
            score: msg.data?.score || 0,
            lines: msg.data?.lines || 0,
            level: msg.data?.level || 1,
            apm: msg.data?.apm || 0,
            pps: msg.data?.pps || 0,
            board: msg.data?.board || prev.board,
            currentPiece: msg.data?.currentPiece || null,
            nextPieces: msg.data?.nextPieces || [],
            holdPiece: msg.data?.holdPiece || null,
            pieces: msg.data?.pieces || 0,
            attack: msg.data?.attack || 0,
            combo: msg.data?.combo || 0,
            b2b: msg.data?.b2b || 0
          }));
        }
        break;
      case 'receive_attack': {
        if (!roundActiveRef.current) break;
        const attackLines = Math.max(0, Number(msg.data?.lines) || 0);
        pendingGarbageRef.current += attackLines;
        setPendingGarbage(pendingGarbageRef.current);
        toast.warning(`${t('battle.attack_received')} ${attackLines} ${t('battle.lines_attack')}!`, { duration: 1500 });
        break;
      }
      case 'round_result': {
        roundActiveRef.current = false;
        gameLogic.pauseGame();
        const winner = msg.winner;
        const scores = msg.scores || matchScoresRef.current;
        setMatchScores(scores);
        setPhase('round_over');
        setMatchResult({
          winnerId: winner || '',
          scores,
          currentMatch: (msg.nextMatch || currentMatch + 1),
        });
        break;
      }
      case 'player_eliminated': {
        const eliminatedId = msg.eliminatedPlayer || msg.userId;
        if (eliminatedId) {
          setOpponents(prev => prev[eliminatedId] ? {
            ...prev,
            [eliminatedId]: { ...prev[eliminatedId], alive: false },
          } : prev);
        }
        if (eliminatedId === user?.id) {
          roundActiveRef.current = false;
          gameLogic.pauseGame();
          setGameOver(true);
        }
        break;
      }
      case 'spectator_joined':
      case 'spectator_left':
        if (typeof (msg as any).spectatorCount === 'number') setSpectatorCount((msg as any).spectatorCount);
        break;
      case 'player_joined':
        if (Array.isArray(msg.participants)) {
          setOpponents(prev => {
            const next = { ...prev };
            for (const p of msg.participants || []) {
              if (p.id === user?.id || next[p.id]) continue;
              next[p.id] = {
                id: p.id,
                username: p.username || 'Player',
                alive: p.alive !== false,
                state: emptyOpponentState(),
              };
            }
            return next;
          });
        }
        break;
      case 'match_ended': {
        roundActiveRef.current = false;
        gameLogic.pauseGame();
        setPhase('finished');
        setGameOver(true);
        setFinalWinner(msg.winner || null);
        if (msg.finalScores) setMatchScores(msg.finalScores);
        onMatchEnded?.(msg.winner || null, msg.finalScores || {});
        break;
      }
      case 'player_left':
        toast.info(t('battle.opponent_left'));
        break;
    }
  }, [lastMessage, user?.id, t, gameLogic, beginRound, startServerCountdown, currentMatch, onMatchEnded]);

  // Send game state updates periodically.
  const stateUpdateRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (phase !== 'playing' || !isConnected) return;

    stateUpdateRef.current = setInterval(() => {
      if (!roundActiveRef.current || gameLogic.gameOver) return;
      sendMessage({
        type: 'game_state_update',
        data: {
          username: user?.username || 'Player',
          score: gameLogic.score,
          lines: gameLogic.lines,
          level: gameLogic.level,
          apm: gameLogic.apm,
          pps: gameLogic.pps,
          board: gameLogic.board,
          pieces: 0,
          attack: 0,
          combo: gameLogic.comboCount,
          b2b: gameLogic.isB2B,
          alive: !gameLogic.gameOver
        }
      });
    }, 100);

    return () => {
      if (stateUpdateRef.current) clearInterval(stateUpdateRef.current);
    };
  }, [phase, isConnected, sendMessage, user, gameLogic.score, gameLogic.lines, gameLogic.level, gameLogic.board, gameLogic.comboCount, gameLogic.isB2B, gameLogic.gameOver, gameLogic.apm, gameLogic.pps]);

  // Report the end of the round once, with the payload the server expects.
  useEffect(() => {
    if (gameLogic.gameOver && roundActiveRef.current && !gameOverSentRef.current && isConnected) {
      gameOverSentRef.current = true;
      roundActiveRef.current = false;
      sendMessage({
        type: 'game_over',
        data: {
          score: gameLogic.score,
          lines: gameLogic.lines,
          level: gameLogic.level,
          duration: Math.round(gameLogic.time * 1000),
          attackSent: attackSentRef.current,
          attackReceived: pendingGarbageRef.current,
        }
      });
    }
  }, [gameLogic.gameOver, isConnected, sendMessage, gameLogic.score, gameLogic.lines, gameLogic.level, gameLogic.time]);

  // Apply queued garbage to the board while playing.
  useEffect(() => {
    if (phase !== 'playing' || pendingGarbage <= 0) return;
    const multiplier = Number(customSettingsRef.current.garbage_multiplier) || 1;
    const lines = Math.max(1, Math.round(pendingGarbage * multiplier));
    const applied = gameLogic.applyGarbage(lines);
    if (applied > 0) {
      pendingGarbageRef.current = Math.max(0, pendingGarbageRef.current - Math.ceil(applied / Math.max(1, multiplier)));
      setPendingGarbage(pendingGarbageRef.current);
    }
  }, [phase, pendingGarbage, gameLogic]);

  const handleRequestNextRound = () => {
    if (!isHost) return;
    setMatchResult(null);
    sendMessage({ type: 'start_game' });
  };

  // Render countdown
  if (phase === 'countdown' || countdown !== null) {
    return (
      <div className="fixed inset-0 bg-background flex items-center justify-center z-50">
        <div className="text-center">
          <div className="text-9xl font-bold text-primary animate-bounce">{countdown ?? 3}</div>
          <p className="text-2xl text-muted-foreground mt-4">
            {t('battle.round')}{currentMatch}{t('battle.round_suffix')} - {t('battle.preparing')}
          </p>
          <div className="flex justify-center gap-8 mt-8">
            <div className="text-center">
              <p className="text-lg font-medium">{user?.username}</p>
              <Badge variant="outline" className="text-2xl px-4 py-1">
                {matchScores[user?.id || ''] || 0}
              </Badge>
            </div>
            <span className="text-3xl font-bold text-muted-foreground">VS</span>
            <div className="text-center">
              <p className="text-lg font-medium">{opponentUsername}</p>
              <Badge variant="outline" className="text-2xl px-4 py-1">
                {Object.entries(matchScores).find(([id]) => id !== user?.id)?.[1] || 0}
              </Badge>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Render round result
  if (matchResult && phase === 'round_over') {
    const isWinner = matchResult.winnerId === user?.id;
    return (
      <div className="fixed inset-0 bg-background/95 flex items-center justify-center z-50">
        <Card className="p-8 max-w-md text-center">
          <div className={`text-6xl mb-4 ${isWinner ? 'text-green-500' : 'text-red-500'}`}>
            {isWinner ? <Trophy className="w-16 h-16 mx-auto" /> : <Zap className="w-16 h-16 mx-auto" />}
          </div>
          <h2 className="text-3xl font-bold mb-2">
            {isWinner ? t('battle.round_win') : t('battle.round_lose')}
          </h2>
          <p className="text-muted-foreground mb-6">
            {t('battle.current_score')}: {matchScores[user?.id || ''] || 0} - {Object.entries(matchScores).find(([id]) => id !== user?.id)?.[1] || 0}
          </p>
          <div className="flex gap-4 justify-center">
            {isHost ? (
              <Button onClick={handleRequestNextRound}>{t('battle.next_round')}</Button>
            ) : (
              <p className="text-sm text-muted-foreground">{t('battle.waiting_host')}</p>
            )}
            <Button variant="outline" onClick={onExit}>{t('battle.exit')}</Button>
          </div>
        </Card>
      </div>
    );
  }

  // Render final result
  if (phase === 'finished' || gameOver) {
    const myScore = matchScores[user?.id || ''] || 0;
    const opponentScore = Object.entries(matchScores).find(([id]) => id !== user?.id)?.[1] || 0;
    const isWinner = finalWinner ? finalWinner === user?.id : myScore > opponentScore;
    return (
      <div className="fixed inset-0 bg-background flex items-center justify-center z-50">
        <Card className="p-8 max-w-lg text-center">
          <div className={`text-6xl mb-4 ${isWinner ? 'text-yellow-500' : 'text-muted-foreground'}`}>
            <Trophy className="w-20 h-20 mx-auto" />
          </div>
          <h2 className="text-4xl font-bold mb-2">
            {isWinner ? t('battle.match_victory') : t('battle.match_over')}
          </h2>
          <p className="text-2xl text-muted-foreground mb-6">
            {t('battle.final_score')}: {myScore} : {opponentScore}
          </p>
          <Button size="lg" onClick={onExit}>{t('battle.return_lobby')}</Button>
        </Card>
      </div>
    );
  }

  // Render game
  return (
    <div className="h-screen bg-background flex flex-col">
      <GameMusicManager isGameActive={phase === 'playing'} isGamePaused={gameLogic.isPaused} />

      <div className="p-2 bg-background/80 backdrop-blur border-b border-border">
        <div className="flex items-center justify-between max-w-6xl mx-auto">
          <Button size="sm" variant="ghost" onClick={onExit}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            {t('battle.exit')}
          </Button>
          <div className="flex items-center gap-2">
            {customSettings.time_limit && (
              <Badge variant="outline">{customSettings.time_limit}s</Badge>
            )}
            {phase === 'paused' && (
              <Badge variant="secondary">{t('battle.paused')}</Badge>
            )}
            {roomMode === 'battle_royale' && (
              <Badge variant="outline">
                {Object.values(opponents).filter(o => o.alive).length + (gameLogic.gameOver ? 0 : 1)} {t('battle.players_remaining')}
              </Badge>
            )}
            {spectatorCount > 0 && (
              <Badge variant="outline">
                <Eye className="h-3 w-3 mr-1" /> {spectatorCount}
              </Badge>
            )}
            {pendingGarbage > 0 && (
              <Badge variant="destructive" className="animate-pulse">
                {t('battle.pending_garbage')}: {pendingGarbage} {t('battle.lines_attack')}
              </Badge>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 flex justify-center items-center overflow-hidden">
        {roomMode === 'versus' ? (
          <TetrioBattleLayout
            player1={{
              state: playerState,
              username: user?.username || 'Player',
              matchWins: matchScores[user?.id || ''] || 0
            }}
            player2={{
              state: opponentState,
              username: opponentUsername,
              matchWins: Object.entries(matchScores).find(([id]) => id !== user?.id)?.[1] || 0
            }}
            matchNumber={currentMatch}
            totalMatches={5}
            cellSize={20}
            enableGhost={settings.enableGhost}
          />
        ) : (
          <UnifiedBattleLayout
            mainPlayer={toBattlePlayerState(user?.id || '', user?.username || 'Player', playerState, matchScores[user?.id || ''] || 0)}
            opponents={Object.values(opponents).map(o => toBattlePlayerState(o.id, o.username, o.state, matchScores[o.id] || 0, o.alive))}
            matchInfo={{ mode: roomMode === 'battle_royale' ? 'battle_royale' : 'ffa', bestOf: 5, currentGame: currentMatch }}
            incomingGarbage={pendingGarbage}
            onBack={onExit}
            isGameActive={phase === 'playing'}
            isPaused={gameLogic.isPaused}
            enableGhost={settings.enableGhost}
          />
        )}
      </div>

      <div className="p-2 text-center text-muted-foreground text-sm border-t border-border">
        {t('battle.clear_lines_attack')}
      </div>
    </div>
  );
};

export default BattleGameView;
