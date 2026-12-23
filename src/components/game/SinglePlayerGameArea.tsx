import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import GameCountdownInArea from '@/components/GameCountdownInArea';
import EnhancedGameBoard from '@/components/EnhancedGameBoard';
import HoldPieceDisplay from '@/components/HoldPieceDisplay';
import NextPiecePreview from '@/components/NextPiecePreview';
import OutOfFocusOverlay from '@/components/OutOfFocusOverlay';
import AchievementDisplay from '@/components/AchievementDisplay';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Pause, Play, Undo2, Redo2 } from 'lucide-react';
import { useTetrisGame } from './TetrisGameProvider';
import { useLanguage } from '@/contexts/LanguageContext';
import FloatingMusicControl from '@/components/FloatingMusicControl';
import BackgroundWallpaper from '@/components/BackgroundWallpaper';
import MobileControls from '@/components/MobileControls';
import { useIsMobile } from '@/hooks/use-mobile';

// 时间格式化为 mm:ss.SSS
const formatMs = (ms: number) => {
  const totalMs = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const milliseconds = totalMs % 1000;
  return `${minutes.toString().padStart(2, '0')}:${seconds
    .toString()
    .padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`;
};

interface SinglePlayerGameAreaProps {
  onActualGameStart?: () => void;
}

const SinglePlayerGameArea: React.FC<SinglePlayerGameAreaProps> = ({
  onActualGameStart
}) => {
  const { user } = useAuth();
  const { actualTheme } = useTheme();
  const { t } = useLanguage();
  const { gameLogic, gameSettings, gameMode } = useTetrisGame();
  
  const [displayTimeMs, setDisplayTimeMs] = useState(0);
  const gameContainerRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();

  const handleAchievementComplete = useCallback((id: string) => {
    gameLogic.removeAchievement?.(id);
  }, [gameLogic]);

  useEffect(() => {
    // Start the game logic (which includes the countdown) when the component mounts
    gameLogic.startGame();
  }, [gameLogic.startGame]);

  const getThemeClasses = () => {
    return actualTheme === 'light' 
      ? 'bg-gray-50 text-gray-900' 
      : 'bg-gray-900 text-white';
  };

  const getBoardThemeClasses = () => {
    return 'bg-transparent';
  };

  const getPanelThemeClasses = () => {
    return 'bg-background/40 border-border/60 backdrop-blur-sm';
  };

  const remainingTimeMs = gameMode.isTimeAttack && gameMode.timeLimit ? Math.max(0, gameMode.timeLimit * 1000 - displayTimeMs) : null;

  // RAF-based precise timing for display and warnings
  useEffect(() => {
    let animationFrameId: number;

    const updateTimer = () => {
      if (gameLogic.gameStarted && !gameLogic.isPaused && !gameLogic.gameOver) {
        setDisplayTimeMs(gameLogic.time * 1000);
      }
      animationFrameId = requestAnimationFrame(updateTimer);
    };

    animationFrameId = requestAnimationFrame(updateTimer);

    return () => cancelAnimationFrame(animationFrameId);
  }, [gameLogic.gameStarted, gameLogic.isPaused, gameLogic.gameOver, gameLogic.time]);

  // 10秒倒计时警告检查
  const showTimeWarning = remainingTimeMs !== null && remainingTimeMs <= 10000 && remainingTimeMs > 0;

  return (
    <div
      ref={gameContainerRef}
      className={`min-h-screen p-4 flex flex-col items-center justify-center ${getThemeClasses()}`}
      tabIndex={0}
      style={{ outline: 'none' }}
    >
      <FloatingMusicControl 
        isGameActive={gameLogic.gameStarted}
        isGamePaused={gameLogic.isPaused} 
      />
      <BackgroundWallpaper>
        <div className={`flex justify-center items-start gap-4 ${isMobile ? 'flex-col p-1' : 'p-4'}`}>
          <div className="w-48 flex flex-col gap-4 h-full">
            <div className={`p-3 rounded-lg border ${getPanelThemeClasses()}`}>
              <HoldPieceDisplay
                holdPiece={gameLogic.holdPiece}
                canHold={gameLogic.canHold}
              />
            </div>
            <div className="flex-grow">
              <AchievementDisplay
                achievements={gameLogic.achievements || []}
                onAchievementComplete={handleAchievementComplete}
              />
            </div>
            {gameMode.id === 'endless' && gameLogic.gameStarted && !gameLogic.gameOver && (
              <Button variant="outline" onClick={() => gameLogic.endGame?.()}>
                {t('game.endEndless')}
              </Button>
            )}
            <div className={`p-4 rounded-lg border ${getPanelThemeClasses()} relative`}>
              <div className="space-y-3">
                <div className="text-center border-b pb-2 mb-3">
                  <div className="font-bold text-lg">
                    {user?.username || user?.email?.split('@')[0] || 'Player'}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>得分:</div>
                  <div className="font-mono text-right">{gameLogic.score.toLocaleString()}</div>
                  <div>行数:</div>
                  <div className="font-mono text-right">{gameLogic.lines}</div>
                  <div>等级:</div>
                  <div className="font-mono text-right">{gameLogic.level}</div>
                  <div>PPS:</div>
                  <div className="font-mono text-right">{gameLogic.pps.toFixed(2)}</div>
                  <div>攻击(APM):</div>
                  <div className="font-mono text-right">{gameLogic.apm.toFixed(1)}</div>
                  <div>{gameMode.isTimeAttack ? '剩余:' : '时间:'}</div>
                  <div className="font-mono text-right flex items-center justify-end gap-2">
                    {gameMode.isTimeAttack && gameMode.timeLimit && (
                      <svg className="w-5 h-5" viewBox="0 0 36 36">
                        <path
                          d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          fill="none"
                          stroke="#e5e7eb"
                          strokeWidth="4"
                        />
                        <path
                          d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          fill="none"
                          stroke="#ef4444"
                          strokeWidth="4"
                          strokeDasharray={`${((remainingTimeMs || 0) / (gameMode.timeLimit * 1000)) * 100}, 100`}
                        />
                      </svg>
                    )}
                    <span className={showTimeWarning ? 'text-red-500 font-bold animate-pulse' : ''}>
                      {gameMode.isTimeAttack && gameMode.timeLimit 
                        ? formatMs(remainingTimeMs || 0)
                        : formatMs(displayTimeMs)}
                      {showTimeWarning && (
                        <span className="ml-1 text-xs">
                          ⚠️ {Math.ceil((remainingTimeMs || 0) / 1000)}秒!
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="relative">
            <div className={`p-4 rounded-lg border ${getBoardThemeClasses()}`}>
              <EnhancedGameBoard
                board={gameLogic.board}
                currentPiece={gameLogic.currentPiece}
                ghostPiece={gameLogic.ghostPiece || null}
                cellSize={isMobile ? 22 : 32}
              />
            </div>
            {gameLogic.phase === 'countdown' && (
              <GameCountdownInArea
                initialCount={3}
                onComplete={() => {}} // No longer needed, logic is in the hook
                isVisible={true}
              />
            )}
            <OutOfFocusOverlay
              show={gameLogic.isPaused && gameLogic.phase === 'playing' && !gameLogic.gameOver}
              onResume={gameLogic.resumeGame}
            />
          </div>
          <div className="w-48">
            <div className={`p-3 rounded-lg border ${getPanelThemeClasses()}`}>
              <NextPiecePreview
                nextPieces={gameLogic.nextPieces}
                compact={false}
              />
            </div>
          </div>
        </div>
      </BackgroundWallpaper>
      {isMobile && (
        <MobileControls
          onMoveLeft={() => gameLogic.movePiece(-1, 0)}
          onMoveRight={() => gameLogic.movePiece(1, 0)}
          onSoftDrop={() => gameLogic.movePiece(0, 1)}
          onHardDrop={gameLogic.hardDrop}
          onRotateClockwise={gameLogic.rotatePieceClockwise}
          onRotateCounterclockwise={gameLogic.rotatePieceCounterclockwise}
          onRotate180={gameLogic.rotatePiece180}
          onHold={gameLogic.holdCurrentPiece}
          onPause={() => (gameLogic.isPaused ? gameLogic.resumeGame() : gameLogic.pauseGame())}
        />
      )}
    </div>
  );
};

export default SinglePlayerGameArea;
