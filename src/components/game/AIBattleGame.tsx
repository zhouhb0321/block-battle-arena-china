import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import OneVsOneGameArea from './OneVsOneGameArea';
import MobileControls from '@/components/MobileControls';
import { useIsMobile } from '@/hooks/use-mobile';
import { useGameLogic } from '@/hooks/useGameLogic';
import { useKeyboardControls } from '@/hooks/useKeyboardControls';
import { useUserSettings } from '@/hooks/useUserSettings';
import { useAuth } from '@/contexts/AuthContext';
import AdSpace from '@/components/AdSpace';
import { findBestPlacementWithHold, getAIThinkTime, getAIActionStep } from '@/utils/aiEngine';
import { calculateAttack } from '@/utils/garbageSystem';
import { buildPieceSequence } from '@/utils/pieceGeneration';
import {
  battleFormatInfo,
  cancelAttack,
  decideLeg,
  ladderStages,
  seriesOver,
  todayChallengeKey,
  tourLegs,
  type BattleDifficulty,
  type BattleFormat,
  type BattleLeg,
} from '@/battle/formats';
import { recordLocalEventResult } from '@/battle/localEventRecords';
import {
  readSealedLocalBattleResult,
  sealLocalBattleResult,
  type SealedLocalBattleResult,
} from '@/battle/localResultSeal';
import type { GameMode, GameSettings } from '@/utils/gameTypes';

interface AIBattleGameProps {
  difficulty: BattleDifficulty;
  format?: BattleFormat;
  onBack: () => void;
}

const difficultyLabel = { easy: '简单', medium: '普通', hard: '困难', expert: '专家' };

function resolveLeg(format: BattleFormat, legIndex: number): BattleLeg {
  if (format === 'tour') return tourLegs[Math.min(legIndex, tourLegs.length - 1)];
  if (format === 'ladder') return 'duel';
  return format;
}

function legMode(leg: BattleLeg): GameMode {
  const info = battleFormatInfo[leg];
  return {
    id: `local-${leg}`,
    displayName: info.name,
    description: info.rule,
    isTimeAttack: info.timeLimit > 0,
    timeLimit: info.timeLimit || undefined,
    targetLines: info.targetLines || undefined,
  };
}

export const AIBattleGame: React.FC<AIBattleGameProps> = ({ difficulty, format = 'duel', onBack }) => {
  const { user } = useAuth();
  const { settings } = useUserSettings();
  const isMobile = useIsMobile();
  const humanOpponent = format === 'local';
  const [gameStarted, setGameStarted] = useState(false);
  const [legIndex, setLegIndex] = useState(0);
  const [round, setRound] = useState(1);
  const [playerWins, setPlayerWins] = useState(0);
  const [aiWins, setAiWins] = useState(0);
  const [tourWins, setTourWins] = useState({ player: 0, ai: 0 });
  const [ladderStage, setLadderStage] = useState(0);
  const [resultText, setResultText] = useState('');
  const [sealedResult, setSealedResult] = useState<SealedLocalBattleResult | null>(null);
  const [sealedSummary, setSealedSummary] = useState('');
  const [pendingPlayer, setPendingPlayer] = useState(0);
  const [pendingAI, setPendingAI] = useState(0);
  const pendingPlayerRef = useRef(0);
  const pendingAIRef = useRef(0);
  const settledRef = useRef(false);
  const [sequence, setSequence] = useState<string[]>([]);
  const startAfterSequence = useRef(false);
  const seedRef = useRef('');
  const playerMaxCombo = useRef(0);
  const opponentMaxCombo = useRef(0);
  const recordedRef = useRef(false);

  const legs = format === 'tour' ? tourLegs : [resolveLeg(format, 0)];
  const leg = resolveLeg(format, legIndex);
  const info = battleFormatInfo[leg];
  const seriesNeed = format === 'tour' ? 1 : format === 'ladder' ? 4 : info.winsNeeded;
  const activeDifficulty: BattleDifficulty = format === 'ladder'
    ? ladderStages[Math.min(ladderStage, ladderStages.length - 1)]
    : format === 'daily' ? 'medium' : difficulty;

  const gameSettings: GameSettings = useMemo(() => ({
    das: settings.das,
    arr: settings.arr,
    sdf: settings.sdf,
    dcd: settings.dcd,
    controls: settings.controls,
    enableGhost: settings.enableGhost,
    enableSound: settings.enableSound,
    masterVolume: settings.masterVolume,
    backgroundMusic: settings.backgroundMusic,
    musicVolume: settings.musicVolume,
    ghostOpacity: settings.ghostOpacity,
    enableWallpaper: settings.enableWallpaper,
    undoSteps: settings.undoSteps,
    wallpaperChangeInterval: settings.wallpaperChangeInterval,
  }), [settings]);

  const sendAttack = (from: 'player' | 'ai', attackData: { linesCleared: number; isTSpin: boolean; isB2B: boolean; combo: number }) => {
    if (!info.garbage || !gameStarted || resultText) return;
    const attack = calculateAttack(attackData.linesCleared, attackData.isTSpin, attackData.isB2B, attackData.combo);
    if (attack <= 0) return;
    if (from === 'player') {
      const cancelled = cancelAttack(pendingPlayerRef.current, attack);
      pendingPlayerRef.current = cancelled.pending;
      setPendingPlayer(cancelled.pending);
      if (cancelled.send > 0) {
        pendingAIRef.current += cancelled.send;
        setPendingAI(pendingAIRef.current);
      }
    } else {
      const cancelled = cancelAttack(pendingAIRef.current, attack);
      pendingAIRef.current = cancelled.pending;
      setPendingAI(cancelled.pending);
      if (cancelled.send > 0) {
        pendingPlayerRef.current += cancelled.send;
        setPendingPlayer(pendingPlayerRef.current);
      }
    }
  };

  const playerGameLogic = useGameLogic({
    gameMode: legMode(leg),
    preGeneratedPieceTypes: sequence,
    onAttack: (attackData) => sendAttack('player', attackData),
  });
  const aiGameLogic = useGameLogic({
    gameMode: legMode(leg),
    preGeneratedPieceTypes: sequence,
    onAttack: (attackData) => sendAttack('ai', attackData),
  });

  const playerLogicRef = useRef(playerGameLogic);
  const aiLogicRef = useRef(aiGameLogic);
  useEffect(() => { playerLogicRef.current = playerGameLogic; });
  useEffect(() => { aiLogicRef.current = aiGameLogic; });

  useEffect(() => {
    playerMaxCombo.current = Math.max(playerMaxCombo.current, playerGameLogic.comboCount);
  }, [playerGameLogic.comboCount]);
  useEffect(() => {
    opponentMaxCombo.current = Math.max(opponentMaxCombo.current, aiGameLogic.comboCount);
  }, [aiGameLogic.comboCount]);

  const stableMoveLeft = useCallback(() => playerLogicRef.current.movePiece(-1, 0), []);
  const stableMoveRight = useCallback(() => playerLogicRef.current.movePiece(1, 0), []);
  const stableSoftDrop = useCallback(() => playerLogicRef.current.movePiece(0, 1), []);
  const stableHardDrop = useCallback(() => playerLogicRef.current.hardDrop(), []);
  const stableRotateCW = useCallback(() => playerLogicRef.current.rotatePieceClockwise(), []);
  const stableRotateCCW = useCallback(() => playerLogicRef.current.rotatePieceCounterclockwise(), []);
  const stableRotate180 = useCallback(() => playerLogicRef.current.rotatePiece180(), []);
  const stableHold = useCallback(() => playerLogicRef.current.holdCurrentPiece(), []);
  const stableInstantSoftDrop = useCallback(() => playerLogicRef.current.instantSoftDrop(), []);
  const stablePause = useCallback(() => {
    if (playerLogicRef.current.isPaused) playerLogicRef.current.resumeGame();
    else playerLogicRef.current.pauseGame();
  }, []);

  const { processHeldKeys } = useKeyboardControls({
    gameSettings,
    gameOver: playerGameLogic.gameOver || Boolean(resultText),
    paused: playerGameLogic.isPaused || !gameStarted,
    onMoveLeft: stableMoveLeft,
    onMoveRight: stableMoveRight,
    onSoftDrop: stableSoftDrop,
    onHardDrop: stableHardDrop,
    onRotateClockwise: stableRotateCW,
    onRotateCounterclockwise: stableRotateCCW,
    onRotate180: stableRotate180,
    onHold: stableHold,
    onPause: stablePause,
    onBackToMenu: onBack,
    onInstantSoftDrop: stableInstantSoftDrop,
  });

  useEffect(() => {
    if (!gameStarted || playerGameLogic.gameOver || resultText) return;
    let animId: number;
    const tick = (ts: number) => {
      processHeldKeys(ts);
      animId = requestAnimationFrame(tick);
    };
    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, [gameStarted, playerGameLogic.gameOver, processHeldKeys, resultText]);

  useEffect(() => {
    if (!humanOpponent || !gameStarted || resultText) return;
    const held = new Set<string>();
    const onKeyDown = (event: KeyboardEvent) => {
      if (['KeyJ', 'KeyL', 'KeyI', 'KeyK', 'KeyU', 'KeyH', 'KeyO'].includes(event.code)) {
        event.preventDefault();
      }
      if (held.has(event.code) || aiLogicRef.current.gameOver || aiLogicRef.current.isPaused) return;
      held.add(event.code);
      const logic = aiLogicRef.current;
      if (event.code === 'KeyJ') logic.movePiece(-1, 0);
      if (event.code === 'KeyL') logic.movePiece(1, 0);
      if (event.code === 'KeyK') logic.movePiece(0, 1);
      if (event.code === 'KeyI') logic.rotatePieceClockwise();
      if (event.code === 'KeyU') logic.rotatePieceCounterclockwise();
      if (event.code === 'KeyH') logic.hardDrop();
      if (event.code === 'KeyO') logic.holdCurrentPiece();
    };
    const onKeyUp = (event: KeyboardEvent) => { held.delete(event.code); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [humanOpponent, gameStarted, resultText]);

  const aiTargetRef = useRef<{ rotation: number; x: number; shouldHold: boolean } | null>(null);
  const aiPhaseRef = useRef<'thinking' | 'holding' | 'rotating' | 'moving' | 'dropping'>('thinking');

  useEffect(() => {
    if (humanOpponent || !gameStarted || aiGameLogic.gameOver || resultText) return;
    const thinkTime = getAIThinkTime(activeDifficulty);
    const actionStep = getAIActionStep(activeDifficulty);
    let thinkTimer: ReturnType<typeof setTimeout> | null = null;
    let actionTimer: ReturnType<typeof setInterval> | null = null;

    const startThinking = () => {
      thinkTimer = setTimeout(() => {
        const logic = aiLogicRef.current;
        const piece = logic.currentPiece;
        const pieceType = piece?.type?.type || piece?.type?.name;
        if (!piece || !pieceType) {
          startThinking();
          return;
        }
        const holdType = logic.holdPiece?.type?.type || logic.holdPiece?.type?.name || null;
        const nextType = logic.nextPieces?.[0]?.type?.type ?? logic.nextPieces?.[0]?.type?.name ?? null;
        const best = findBestPlacementWithHold(logic.board, pieceType, holdType, nextType, activeDifficulty);
        if (!best) {
          logic.hardDrop();
          aiPhaseRef.current = 'thinking';
          startThinking();
          return;
        }
        aiTargetRef.current = { rotation: best.targetRotation, x: best.targetX, shouldHold: best.shouldHold };
        aiPhaseRef.current = best.shouldHold ? 'holding' : 'rotating';
        startExecuting();
      }, thinkTime);
    };

    const startExecuting = () => {
      actionTimer = setInterval(() => {
        const logic = aiLogicRef.current;
        const piece = logic.currentPiece;
        const target = aiTargetRef.current;
        if (!piece || !target) {
          if (actionTimer) clearInterval(actionTimer);
          aiPhaseRef.current = 'thinking';
          startThinking();
          return;
        }
        if (aiPhaseRef.current === 'holding') {
          logic.holdCurrentPiece();
          aiPhaseRef.current = 'rotating';
          return;
        }
        if (aiPhaseRef.current === 'rotating') {
          if ((piece.rotation || 0) !== target.rotation) {
            logic.rotatePieceClockwise();
            return;
          }
          aiPhaseRef.current = 'moving';
        }
        if (aiPhaseRef.current === 'moving') {
          if (piece.x < target.x) { logic.movePiece(1, 0); return; }
          if (piece.x > target.x) { logic.movePiece(-1, 0); return; }
          aiPhaseRef.current = 'dropping';
        }
        if (aiPhaseRef.current === 'dropping') {
          logic.hardDrop();
          aiTargetRef.current = null;
          aiPhaseRef.current = 'thinking';
          if (actionTimer) clearInterval(actionTimer);
          startThinking();
        }
      }, actionStep);
    };

    aiPhaseRef.current = 'thinking';
    startThinking();
    return () => {
      if (thinkTimer) clearTimeout(thinkTimer);
      if (actionTimer) clearInterval(actionTimer);
    };
  }, [humanOpponent, gameStarted, aiGameLogic.gameOver, activeDifficulty, resultText, leg, round]);

  useEffect(() => {
    if (!gameStarted || resultText || !info.garbage) return;
    if (pendingPlayer > 0 && !playerGameLogic.gameOver) {
      const applied = playerGameLogic.applyGarbage(pendingPlayer);
      if (applied > 0) {
        pendingPlayerRef.current = Math.max(0, pendingPlayerRef.current - applied);
        setPendingPlayer(pendingPlayerRef.current);
      }
    }
    if (pendingAI > 0 && !aiGameLogic.gameOver) {
      const applied = aiGameLogic.applyGarbage(pendingAI);
      if (applied > 0) {
        pendingAIRef.current = Math.max(0, pendingAIRef.current - applied);
        setPendingAI(pendingAIRef.current);
      }
    }
  }, [gameStarted, resultText, info.garbage, pendingPlayer, pendingAI]);

  useEffect(() => {
    if (format !== 'tide' || !gameStarted || resultText) return;
    const timer = window.setInterval(() => {
      if (!playerLogicRef.current.gameOver) playerLogicRef.current.applyGarbage(1, 3);
      if (!aiLogicRef.current.gameOver) aiLogicRef.current.applyGarbage(1, 7);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [format, gameStarted, resultText, round, legIndex]);

  const startLeg = (nextLegIndex = legIndex, nextRound = round) => {
    const seed = format === 'daily'
      ? `daily-${todayChallengeKey()}`
      : `local-${format}-${nextLegIndex}-${nextRound}-${Date.now()}`;
    seedRef.current = seed;
    startAfterSequence.current = true;
    settledRef.current = false;
    recordedRef.current = false;
    pendingPlayerRef.current = 0;
    pendingAIRef.current = 0;
    playerMaxCombo.current = 0;
    opponentMaxCombo.current = 0;
    // 先停掉上一局，避免旧的顶死状态在新序列就绪前立刻再结算一局。
    setGameStarted(false);
    playerLogicRef.current.pauseGame();
    aiLogicRef.current.pauseGame();
    setPendingPlayer(0);
    setPendingAI(0);
    setResultText('');
    setSealedResult(null);
    setSealedSummary('');
    setSequence(buildPieceSequence(seed));
  };

  useEffect(() => {
    if (!startAfterSequence.current || sequence.length < 7) return;
    startAfterSequence.current = false;
    playerLogicRef.current.startGame(seedRef.current, { skipCountdown: true });
    aiLogicRef.current.startGame(seedRef.current, { skipCountdown: true });
    setGameStarted(true);
  }, [sequence]);

  const matchFinished = (nextPlayerWins: number, nextAiWins: number, winner: 'player' | 'opponent' | 'draw') => {
    if (format === 'tour') {
      const tourPlayer = tourWins.player + (winner === 'player' ? 1 : 0);
      const tourAi = tourWins.ai + (winner === 'opponent' ? 1 : 0);
      return seriesOver(tourPlayer, tourAi, 2) || legIndex >= legs.length - 1;
    }
    if (format === 'ladder') {
      return winner !== 'player' || ladderStage >= ladderStages.length - 1;
    }
    return seriesOver(nextPlayerWins, nextAiWins, seriesNeed) || winner === 'draw' && format !== 'duel';
  };

  const finishLeg = (winner: 'player' | 'opponent' | 'draw') => {
    if (settledRef.current) return;
    settledRef.current = true;
    playerGameLogic.pauseGame();
    aiGameLogic.pauseGame();
    const nextPlayerWins = playerWins + (winner === 'player' ? 1 : 0);
    const nextAiWins = aiWins + (winner === 'opponent' ? 1 : 0);
    setPlayerWins(nextPlayerWins);
    setAiWins(nextAiWins);
    void sealLocalBattleResult({
      format,
      seed: seedRef.current,
      winner,
      playerScore: playerGameLogic.score,
      playerLines: playerGameLogic.lines,
      opponentScore: aiGameLogic.score,
      opponentLines: aiGameLogic.lines,
      playerWins: nextPlayerWins,
      opponentWins: nextAiWins,
    }).then(async (sealed) => {
      const opened = await readSealedLocalBattleResult(sealed);
      if (!opened) {
        setSealedResult(null);
        setSealedSummary('本局成绩校验失败，结果已作废。');
        return;
      }
      setSealedResult(sealed);
      setSealedSummary(`本局你 ${opened.playerLines} 行 / ${opened.playerScore} 分，对手 ${opened.opponentLines} 行 / ${opened.opponentScore} 分。本机成绩已封存，改动后不会生效，也不计入正式排行。`);
    });

    const finished = matchFinished(nextPlayerWins, nextAiWins, winner);
    if (finished && !recordedRef.current) {
      recordedRef.current = true;
      recordLocalEventResult(format, {
        won: winner === 'player' && (format !== 'ladder' || ladderStage >= ladderStages.length - 1),
        score: playerGameLogic.score,
        lines: playerGameLogic.lines,
        time: playerGameLogic.time,
      });
    }

    if (format === 'tour') {
      const tourPlayer = tourWins.player + (winner === 'player' ? 1 : 0);
      const tourAi = tourWins.ai + (winner === 'opponent' ? 1 : 0);
      setTourWins({ player: tourPlayer, ai: tourAi });
      if (seriesOver(tourPlayer, tourAi, 2) || legIndex >= legs.length - 1) {
        setResultText(tourPlayer > tourAi ? '你赢得三项巡回' : tourAi > tourPlayer ? '陪练赢得三项巡回' : '三项巡回平局');
      } else {
        setResultText(`${winner === 'player' ? '你拿下' : winner === 'opponent' ? '陪练拿下' : '战平'}${info.name} · 巡回 ${tourPlayer} : ${tourAi}`);
      }
      return;
    }

    if (format === 'ladder') {
      if (winner === 'player' && ladderStage < ladderStages.length - 1) {
        setResultText(`你通过${difficultyLabel[activeDifficulty]}关`);
      } else if (winner === 'player') {
        setResultText('你完成晋级挑战');
      } else {
        setResultText(`晋级止步于${difficultyLabel[activeDifficulty]}关`);
      }
      return;
    }

    if (!seriesOver(nextPlayerWins, nextAiWins, seriesNeed) && winner !== 'draw') {
      setResultText(`${winner === 'player' ? '你拿下这一局' : '对手拿下这一局'} · ${nextPlayerWins} : ${nextAiWins}`);
    } else if (winner === 'draw' && !seriesOver(nextPlayerWins, nextAiWins, seriesNeed)) {
      setResultText(`本局平局 · ${nextPlayerWins} : ${nextAiWins}`);
    } else {
      setResultText(nextPlayerWins > nextAiWins ? `你赢得${battleFormatInfo[format].name}` : nextAiWins > nextPlayerWins ? `对手赢得${battleFormatInfo[format].name}` : '本场平局');
    }
  };

  useEffect(() => {
    if (!gameStarted || resultText || settledRef.current) return;
    const winner = decideLeg(leg, {
      gameOver: playerGameLogic.gameOver,
      lines: playerGameLogic.lines,
      score: playerGameLogic.score,
      time: playerGameLogic.time,
      combo: playerMaxCombo.current,
    }, {
      gameOver: aiGameLogic.gameOver,
      lines: aiGameLogic.lines,
      score: aiGameLogic.score,
      time: aiGameLogic.time,
      combo: opponentMaxCombo.current,
    });
    if (winner) finishLeg(winner);
  }, [gameStarted, resultText, leg, playerGameLogic.gameOver, playerGameLogic.lines, playerGameLogic.score, playerGameLogic.time, playerGameLogic.comboCount, aiGameLogic.gameOver, aiGameLogic.lines, aiGameLogic.score, aiGameLogic.time, aiGameLogic.comboCount]);

  const continueMatch = () => {
    if (!sealedResult) return;
    if (format === 'tour') {
      if (seriesOver(tourWins.player, tourWins.ai, 2) || legIndex >= legs.length - 1) {
        setLegIndex(0);
        setTourWins({ player: 0, ai: 0 });
        setPlayerWins(0);
        setAiWins(0);
        setRound(1);
        startLeg(0, 1);
        return;
      }
      const next = legIndex + 1;
      setLegIndex(next);
      setPlayerWins(0);
      setAiWins(0);
      setRound(1);
      startLeg(next, 1);
      return;
    }
    if (format === 'ladder') {
      if (playerWins > aiWins && ladderStage < ladderStages.length - 1 && resultText.startsWith('你通过')) {
        const nextStage = ladderStage + 1;
        setLadderStage(nextStage);
        setPlayerWins(0);
        setAiWins(0);
        setRound(nextStage + 1);
        startLeg(nextStage, nextStage + 1);
        return;
      }
      setLadderStage(0);
      setPlayerWins(0);
      setAiWins(0);
      setRound(1);
      startLeg(0, 1);
      return;
    }
    if (seriesOver(playerWins, aiWins, seriesNeed)) {
      setPlayerWins(0);
      setAiWins(0);
      setRound(1);
      startLeg(legIndex, 1);
      return;
    }
    const nextRound = round + 1;
    setRound(nextRound);
    startLeg(legIndex, nextRound);
  };

  const boardState = (logic: typeof playerGameLogic) => ({
    board: logic.board,
    currentPiece: logic.currentPiece,
    nextPieces: logic.nextPieces,
    holdPiece: logic.holdPiece,
    canHold: logic.canHold,
    isHolding: false,
    score: logic.score,
    lines: logic.lines,
    level: logic.level,
    gameOver: logic.gameOver,
    paused: logic.isPaused,
    pps: logic.pps,
    apm: logic.apm,
    combo: logic.comboCount,
    b2b: logic.isB2B,
    pieces: 0,
    attack: 0,
    startTime: null,
    endTime: null,
    ghostPiece: logic.ghostPiece,
    clearingLines: [],
    achievements: [],
  });

  const opponentName = humanOpponent ? '右侧玩家' : `本机陪练（${difficultyLabel[activeDifficulty]}）`;
  const continueLabel = format === 'tour' && !seriesOver(tourWins.player, tourWins.ai, 2) && legIndex < legs.length - 1
    ? '进入下一项'
    : format === 'ladder' && resultText.startsWith('你通过')
      ? '进入下一关'
      : seriesOver(playerWins, aiWins, seriesNeed) || format !== 'duel'
        ? '再赛一场'
        : '下一局';

  return (
    <div className="h-full flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-card border-b">
        <Button variant="outline" onClick={onBack}>返回大厅</Button>
        <div className="text-center">
          <h2 className="text-xl font-bold">{battleFormatInfo[format].name}</h2>
          <p className="text-sm text-muted-foreground">
            {humanOpponent ? '同机双人' : `本机陪练 · ${difficultyLabel[activeDifficulty]}`} · {info.name}
            {format === 'duel' ? ` · 第 ${round} 局 · ${playerWins} : ${aiWins}` : ''}
            {format === 'tour' ? ` · 巡回 ${tourWins.player} : ${tourWins.ai}` : ''}
            {format === 'ladder' ? ` · 第 ${ladderStage + 1} / 4 关` : ''}
            {format === 'combo' ? ` · 最高连击 ${playerMaxCombo.current} : ${opponentMaxCombo.current}` : ''}
            {format === 'daily' ? ` · ${todayChallengeKey()}` : ''}
          </p>
        </div>
        {!gameStarted ? (
          <Button onClick={() => startLeg(0, 1)}>开始对战</Button>
        ) : (
          <Button onClick={onBack} variant="outline">结束对战</Button>
        )}
      </div>

      <p className="px-4 py-2 text-sm text-muted-foreground">
        {battleFormatInfo[format].rule}
        {humanOpponent ? ' 这是同机对战，不是线上匹配。' : ' 对手是本机陪练，不是线上匹配。'}
      </p>
      {(pendingPlayer > 0 || pendingAI > 0) && (
        <p className="px-4 text-sm">待落垃圾：你 {pendingPlayer} 行 · 对手 {pendingAI} 行</p>
      )}

      {!gameStarted && (
        <div className="p-6 text-center space-y-3">
          <p>{humanOpponent ? '左侧用方向键，右侧用 J / L / I / K / H / O。' : '先看规则，再开始。键盘或下方触控都可以操作。'}</p>
          <Button onClick={() => startLeg(0, 1)}>开始对战</Button>
        </div>
      )}

      {gameStarted && (
        <div className="flex-1 overflow-hidden">
          <OneVsOneGameArea
            player1State={boardState(playerGameLogic)}
            player1Username={user?.username || '玩家'}
            player2State={boardState(aiGameLogic)}
            player2Username={opponentName}
            gameSettings={gameSettings}
            matchNumber={round}
            totalMatches={seriesNeed * 2 - 1}
            player1MatchWins={format === 'tour' ? tourWins.player : playerWins}
            player2MatchWins={format === 'tour' ? tourWins.ai : aiWins}
          />
        </div>
      )}

      {isMobile && gameStarted && !resultText && !humanOpponent && (
        <MobileControls
          onMoveLeft={stableMoveLeft}
          onMoveRight={stableMoveRight}
          onSoftDrop={stableSoftDrop}
          onHardDrop={stableHardDrop}
          onRotateClockwise={stableRotateCW}
          onRotateCounterclockwise={stableRotateCCW}
          onRotate180={stableRotate180}
          onHold={stableHold}
          onPause={stablePause}
        />
      )}

      {resultText && (
        <div className="fixed inset-0 z-50 bg-background/90 flex items-center justify-center p-4">
          <div className="bg-card border rounded-2xl p-6 max-w-md w-full text-center space-y-4">
            <h3 className="text-2xl font-bold">{resultText}</h3>
            <p className="text-sm text-muted-foreground">
              {sealedSummary || '正在封存本局成绩…'}
            </p>
            <AdSpace slotCode="post_match_card" className="mx-auto" />
            <div className="flex justify-center gap-3">
              <Button onClick={continueMatch}>{continueLabel}</Button>
              <Button variant="outline" onClick={onBack}>返回大厅</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
