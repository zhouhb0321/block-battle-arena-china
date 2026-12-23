
import React, { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import TetrisGame from './TetrisGame';

interface GameLauncherProps {
  onBackToMenu: () => void;
}

const GameLauncher: React.FC<GameLauncherProps> = ({ onBackToMenu }) => {
  const { user } = useAuth();
  const [gameStarted, setGameStarted] = useState(false);
  const [gameConfig, setGameConfig] = useState<any>(null);

  React.useEffect(() => {
    const selectedMode = (window as any).selectedGameMode;
    if (selectedMode) {
      console.log('Starting game with selected mode:', selectedMode);
      setGameConfig({ gameType: 'singleplayer', gameMode: selectedMode });
      // Clean up the global variable
      delete (window as any).selectedGameMode;
    } else {
      // 未指定模式时进入模式选择，避免直接掉进不会结束的无尽局。
      console.log('No selected mode, showing mode selector');
      setGameConfig({ gameType: 'singleplayer' });
    }
    setGameStarted(true);
  }, []);

  const handleBackToMenu = () => {
    console.log('Back to menu from game');
    setGameStarted(false);
    setGameConfig(null);
    onBackToMenu();
  };

  if (gameStarted && gameConfig) {
    return (
      <TetrisGame 
        gameConfig={gameConfig}
        onBackToMenu={handleBackToMenu}
      />
    );
  }

  return (
    <div className="text-center p-8 min-h-screen flex flex-col items-center justify-center">
      <div className="mb-4">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      </div>
      <p className="text-muted-foreground mb-4">正在进入游戏…</p>
      <button 
        onClick={handleBackToMenu}
        className="text-primary hover:underline"
      >
        返回菜单
      </button>
    </div>
  );
};

export default GameLauncher;
