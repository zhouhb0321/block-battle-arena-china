
import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { supabase } from '@/integrations/supabase/client';
import GameLauncher from '@/components/GameLauncher';
import MultiPlayerMenu from '@/components/menus/MultiPlayerMenu';
import SettingsMenu from '@/components/menus/SettingsMenu';
import RankedMatchmakingSystem from '@/components/RankedMatchmakingSystem';
import PracticeMode from '@/components/PracticeMode';
import AuthModal from '@/components/AuthModal';
import NavigationBar from '@/components/NavigationBar';
import ReplaySystem from '@/components/ReplaySystem';
import LeaderboardView from '@/components/LeaderboardView';
import ProfilePage from '@/components/ProfilePage';

import AdSpace from '@/components/AdSpace';
import TeamGameArea from '@/components/game/TeamGameArea';
import { AIBattleGame } from '@/components/game/AIBattleGame';
import ArenaLobby from '@/components/ArenaLobby';
import { battleFormats, type BattleDifficulty, type BattleFormat } from '@/battle/formats';
import BattleRoomLobby from '@/components/battle/BattleRoomLobby';
import BattleGameView from '@/components/battle/BattleGameView';
import BattleHistoryPage from '@/components/BattleHistoryPage';
import KeyboardShortcutsHelp from '@/components/KeyboardShortcutsHelp';
import OnboardingTutorial from '@/components/OnboardingTutorial';
import FeedbackButton from '@/components/FeedbackButton';
import { toast } from 'sonner';
import type { ViewType } from '@/types/navigation';
import { GAME_MODES } from '@/utils/gameTypes';

const Index = () => {
  const { user, isAuthenticated, loginAsGuest, hasPermission, checkSubscription } = useAuth();
  const { t } = useLanguage();
  const [currentView, setCurrentView] = useState<ViewType>('home');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [battleRoomId, setBattleRoomId] = useState<string | null>(null);
  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(null);
  const [pendingSubscriptionSync, setPendingSubscriptionSync] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  // 来自受保护路由的重定向：自动弹出登录框
  useEffect(() => {
    const state = location.state as { requireAuth?: boolean; from?: string } | null;
    if (state?.requireAuth && !isAuthenticated) {
      setShowAuthModal(true);
      toast.info(t('auth.loginRequiredForPage') || '该页面需要登录后访问');
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location, isAuthenticated, navigate, t]);

  // Check if new user needs onboarding
  useEffect(() => {
    const hasCompletedOnboarding = localStorage.getItem('onboarding-completed');
    if (!hasCompletedOnboarding && isAuthenticated) {
      setShowOnboarding(true);
    }
  }, [isAuthenticated]);

  // F1 or ? key to open shortcuts help
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1' || (e.key === '?' && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        setShowShortcutsHelp(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // 检查 URL 参数中的房间号或支付回跳状态
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const roomCode = urlParams.get('room');
    const subscriptionResult = urlParams.get('subscription');

    if (subscriptionResult === 'success') {
      window.history.replaceState({}, document.title, window.location.pathname);
      toast.success('支付成功，正在同步您的会员权益...');
      setPendingSubscriptionSync(true);
    } else if (subscriptionResult === 'cancelled') {
      window.history.replaceState({}, document.title, window.location.pathname);
      toast.info('已取消本次订阅结账');
    }
    
    if (roomCode) {
      console.log('[Index] 检测到房间号参数:', roomCode);
      // 清除 URL 参数（避免刷新时重复处理）
      window.history.replaceState({}, document.title, window.location.pathname);
      
      if (isAuthenticated) {
        // 已登录，尝试加入房间
        handleJoinRoomByCode(roomCode);
      } else {
        // 未登录，保存房间号并显示登录框
        setPendingRoomCode(roomCode);
        setShowAuthModal(true);
      }
    }
  }, []);

  // 登录后处理待加入的房间
  useEffect(() => {
    if (isAuthenticated && pendingRoomCode) {
      handleJoinRoomByCode(pendingRoomCode);
      setPendingRoomCode(null);
    }
  }, [isAuthenticated, pendingRoomCode]);

  // 支付回跳后，等待登录会话恢复完成再与 Stripe 同步会员权益
  useEffect(() => {
    if (pendingSubscriptionSync && isAuthenticated && user && !user.isGuest) {
      setPendingSubscriptionSync(false);
      void checkSubscription({ syncWithStripe: true });
    }
  }, [pendingSubscriptionSync, isAuthenticated, user, checkSubscription]);

  // 通过房间号加入房间
  const handleJoinRoomByCode = async (roomCode: string) => {
    try {
      const { data, error } = await supabase
        .from('battle_rooms')
        .select('id')
        .eq('room_code', roomCode)
        .eq('status', 'waiting')
        .single();
      
      if (error || !data) {
        toast.error('房间不存在或已关闭');
        return;
      }
      
      setBattleRoomId(data.id);
      setCurrentView('battle-lobby');
    } catch (err) {
      console.error('[Index] 加入房间失败:', err);
      toast.error('加入房间失败');
    }
  };

  // 调试管理员状态
  useEffect(() => {
    console.log('Index页面用户状态更新:', { 
      user: user?.email, 
      isAdmin: user?.isAdmin, 
      isAuthenticated 
    });
  }, [user, isAuthenticated]);

  // Reset to main menu when user logs out
  useEffect(() => {
    if (!isAuthenticated && !['home', 'game', 'settings', 'leaderboard', 'practice', 'ai-battle'].includes(currentView)) {
      setCurrentView('home');
    }
  }, [isAuthenticated, currentView]);

  const handleBackToMenu = () => {
    setCurrentView('home');
  };

  const handleWatchReplay = (replayId: string) => {
    navigate(`/replay/${replayId}`);
  };

  const handleViewChange = (view: ViewType) => {
    console.log('视图切换请求:', { view, isAuthenticated, isAdmin: user?.isAdmin });
    
    // Gated features (login required): AI/Practice, Replays, Friends/Chat (in UserMenu),
    // Ranked / Online battle / Battle history / Admin. Settings & single-player & leaderboard are open to guests.
    const gatedViews: ViewType[] = ['replays', 'ranked', 'ranked-game', 'admin', 'multiplayer', 'battle-history', 'battle-lobby', 'battle-game', 'team-battle'];
    if (!isAuthenticated && gatedViews.includes(view)) {
      setShowAuthModal(true);
      return;
    }
    
    // 管理员权限检查：跳转独立 /admin 路由
    if (view === 'admin') {
      if (!hasPermission('admin.access')) {
        toast.error('当前账号无管理后台访问权限');
        return;
      }
      navigate('/admin');
      return;
    }
    
    setCurrentView(view);
  };

  const handleGameModeStart = (gameType: string, gameMode: any) => {
    console.log('Starting game directly with mode:', gameMode);
    setCurrentView('game');
    // Store game mode for TetrisGame component
    (window as any).selectedGameMode = gameMode;
  };

  const renderCurrentView = () => {
    switch (currentView) {
      case 'game':
        return (
          <GameLauncher 
            onBackToMenu={handleBackToMenu}
          />
        );
      case 'multiplayer':
        return (
          <MultiPlayerMenu 
            onSelectMode={(mode, config) => {
              if (mode === 'battle-lobby' && config?.roomId) {
                setBattleRoomId(config.roomId);
                setCurrentView('battle-lobby');
              } else if (mode === 'ranked') {
                setCurrentView('ranked');
              } else if (mode === 'ai-battle') {
                setCurrentView('ai-battle');
              } else if (mode === 'team-battle' && config?.roomId) {
                setBattleRoomId(config.roomId);
                setCurrentView('team-battle');
              } else {
                // Default to game view for other modes
                setCurrentView('game');
              }
            }} 
            onBack={handleBackToMenu}
          />
        );
      case 'battle-lobby':
        return battleRoomId ? (
          <BattleRoomLobby 
            roomId={battleRoomId}
            onStartGame={(room) => {
              const isTeamRoom = Boolean(
                room?.custom_settings?.team_mode || room?.team_mode || room?.mode === 'league'
              );
              setCurrentView(isTeamRoom ? 'team-battle' : 'battle-game');
            }}
            onLeave={() => {
              setBattleRoomId(null);
              setCurrentView('multiplayer'); // 返回多人模式菜单
            }}
          />
        ) : null;
      case 'battle-game':
        return battleRoomId ? (
          <BattleGameView 
            roomId={battleRoomId}
            onExit={() => {
              setBattleRoomId(null);
              setCurrentView('multiplayer'); // 返回多人模式菜单
            }}
          />
        ) : null;
      case 'team-battle':
        return (
          <TeamGameArea 
            roomId={battleRoomId || 'team-room'}
            onExit={() => {
              setBattleRoomId(null);
              setCurrentView('multiplayer'); // 返回多人模式菜单
            }}
          />
        );
      case 'ranked':
        return (
          <RankedMatchmakingSystem 
            onStartMatch={() => {}} 
            onBack={() => setCurrentView('multiplayer')}
          />
        );
      case 'ranked-game':
        // Ranked game uses the same component with internal game state
        return (
          <RankedMatchmakingSystem 
            onStartMatch={() => {}} 
            onBack={() => setCurrentView('multiplayer')}
          />
        );
      case 'practice':
        return (
          <PracticeMode 
            onGameStart={(gameType, options) => {
              console.log('Practice game start:', gameType, options);
              // AI对战模式：显示AI战斗提示
              if (gameType === 'practice' && options?.botDifficulty) {
                setCurrentView('ai-battle');
                (window as any).aiBattleOptions = options;
              } else {
                // 其他练习模式（T-Spin练习等）
                handleGameModeStart('practice', options?.gameMode || GAME_MODES[0]);
              }
            }}
            onBack={handleBackToMenu}
          />
        );
      case 'ai-battle': {
        const options = (window as any).aiBattleOptions || {};
        const format = battleFormats.includes(options.format) ? options.format as BattleFormat : 'duel';
        const difficulty = (['easy', 'medium', 'hard', 'expert'] as BattleDifficulty[]).includes(options.botDifficulty)
          ? options.botDifficulty as BattleDifficulty
          : 'medium';
        return <AIBattleGame difficulty={difficulty} format={format} onBack={handleBackToMenu} />;
      }
      case 'settings':
        return (
          <SettingsMenu 
            onBackToMenu={handleBackToMenu}
          />
        );
      case 'replays':
        return (
          <div className="max-w-6xl mx-auto space-y-6">
            <ReplaySystem />
            
          </div>
        );
      case 'admin':
        return null;
      case 'battle-history':
        return (
          <BattleHistoryPage 
            onBack={handleBackToMenu}
            onWatchReplay={handleWatchReplay}
          />
        );
      case 'leaderboard':
        return <LeaderboardView onBack={handleBackToMenu} />;
      case 'profile':
        return (
          <ProfilePage
            onBack={handleBackToMenu}
            onOpenReplay={(replayId) => navigate(`/replay/${replayId}`)}
          />
        );
      case 'home':
      default:
        return (
          <div className="space-y-8">
            <ArenaLobby
              username={user?.username}
              isAuthenticated={isAuthenticated}
              onStartEvent={async (format, difficulty) => {
                if (!isAuthenticated) await loginAsGuest();
                (window as any).aiBattleOptions = { botDifficulty: difficulty, format };
                setCurrentView('ai-battle');
              }}
              onStartSolo={async (modeId) => {
                if (!isAuthenticated) await loginAsGuest();
                handleGameModeStart('singleplayer', GAME_MODES.find((mode) => mode.id === modeId));
              }}
              onOpenPractice={async () => {
                if (!isAuthenticated) await loginAsGuest();
                setCurrentView('practice');
              }}
              onOpenOnline={() => {
                if (!isAuthenticated) {
                  setShowAuthModal(true);
                  return;
                }
                handleViewChange('multiplayer');
              }}
              onOpenLeaderboard={() => handleViewChange('leaderboard')}
            />
            <div className="flex justify-center px-2 pb-4">
              <AdSpace slotCode="lobby_bottom" className="w-full" />
            </div>
          </div>
        );
    }
  };

  return (
    <div className="min-h-screen bg-game-gradient-bg">
      <NavigationBar 
        currentView={currentView}
        onViewChange={handleViewChange}
        onAuthModalOpen={() => setShowAuthModal(true)}
      />
      <main className="container mx-auto px-4 py-8">
        {renderCurrentView()}
      </main>

      {/* Auth Modal */}
      <AuthModal 
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
      />

      {/* Keyboard Shortcuts Help */}
      <KeyboardShortcutsHelp
        isOpen={showShortcutsHelp}
        onClose={() => setShowShortcutsHelp(false)}
      />

      {/* New User Onboarding */}
      <OnboardingTutorial
        isOpen={showOnboarding}
        onClose={() => {
          setShowOnboarding(false);
          localStorage.setItem('onboarding-completed', 'true');
        }}
        onComplete={() => {
          setShowOnboarding(false);
          localStorage.setItem('onboarding-completed', 'true');
        }}
      />

      {/* Feedback Button */}
      <FeedbackButton />
    </div>
  );
};

export default Index;
