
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

import AdminPanel from '@/components/AdminPanel';
import AdSpace from '@/components/AdSpace';
import EnhancedMusicPlayer from '@/components/EnhancedMusicPlayer';
import OneVsOneGameArea from '@/components/game/OneVsOneGameArea';
import TeamGameArea from '@/components/game/TeamGameArea';
import { AIBattleGame } from '@/components/game/AIBattleGame';
import BattleRoomLobby from '@/components/battle/BattleRoomLobby';
import BattleGameView from '@/components/battle/BattleGameView';
import BattleHistoryPage from '@/components/BattleHistoryPage';
import KeyboardShortcutsHelp from '@/components/KeyboardShortcutsHelp';
import OnboardingTutorial from '@/components/OnboardingTutorial';
import FeedbackButton from '@/components/FeedbackButton';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Play, Users, Trophy, Settings, LogIn, Music, ArrowLeft, GraduationCap, HelpCircle, Lock } from 'lucide-react';
import { toast } from 'sonner';
import type { ViewType } from '@/types/navigation';
import { GAME_MODES } from '@/utils/gameTypes';

const Index = () => {
  const { user, isAuthenticated, loginAsGuest } = useAuth();
  const { t } = useLanguage();
  const [currentView, setCurrentView] = useState<ViewType>('home');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [battleRoomId, setBattleRoomId] = useState<string | null>(null);
  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(null);
  const [selectedReplayId, setSelectedReplayId] = useState<string | null>(null);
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

  // 检查 URL 参数中的房间号
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const roomCode = urlParams.get('room');
    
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
    setSelectedReplayId(replayId);
    setCurrentView('replays');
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
    
    // 管理员权限检查
    if (view === 'admin' && !user?.isAdmin) {
      console.log('非管理员用户尝试访问管理面板');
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
      case 'ai-battle':
        return <AIBattleGame difficulty={(window as any).aiBattleOptions?.botDifficulty || 'medium'} format={(window as any).aiBattleOptions?.format || 'duel'} onBack={handleBackToMenu} />;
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
        return <AdminPanel />;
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
          <div className="space-y-12 animate-fade-in">
            {/* Hero Section */}
            <div className="text-center space-y-6 py-12">
              <h1 className="text-5xl md:text-7xl font-bold bg-game-gradient-primary bg-clip-text text-transparent">
                {t('game.title')}
              </h1>
              <p className="text-xl md:text-2xl text-foreground/80 max-w-3xl mx-auto leading-relaxed">
                {t('game.description')}
              </p>
              {user && (
                <div className="inline-block px-6 py-3 bg-game-gradient-primary rounded-full text-white font-medium shadow-lg">
                  {t('common.welcome')}, {user.username}!
                </div>
              )}
            </div>

            {/* Quick Start Actions */}
            <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
              <Button 
                size="lg"
                onClick={async () => {
                  if (!isAuthenticated) {
                    await loginAsGuest();
                  }
                  handleViewChange('game');
                }}
                className="bg-game-gradient-primary hover:opacity-90 text-white px-8 py-4 text-lg font-medium rounded-xl shadow-lg hover:shadow-xl transition-all duration-300"
              >
                <Play className="w-6 h-6 mr-3" />
                {isAuthenticated ? t('game.play') : '游客开始单机'}
              </Button>
              
              <Button 
                size="lg"
                variant="outline"
                onClick={() => handleViewChange('multiplayer')}
                disabled={!isAuthenticated}
                className="border-2 border-primary px-8 py-4 text-lg font-medium rounded-xl hover:bg-primary hover:text-primary-foreground transition-all duration-300"
              >
                <Users className="w-6 h-6 mr-3" />
                {t('nav.multiplayer')}
              </Button>
              
              {!isAuthenticated && (
                <>
                  <Button
                    size="lg"
                    variant="outline"
                    onClick={async () => {
                      await loginAsGuest();
                      toast.success(t('auth.guestLoginSuccess') || 'Guest login success');
                    }}
                    className="border-2 border-primary px-8 py-4 text-lg font-medium rounded-xl hover:bg-primary hover:text-primary-foreground transition-all duration-300"
                  >
                    <Play className="w-6 h-6 mr-3" />
                    {t('auth.guestLogin') || '游客试玩'}
                  </Button>
                  <Button 
                    size="lg"
                    onClick={() => setShowAuthModal(true)}
                    className="bg-game-gradient-secondary hover:opacity-90 text-white px-8 py-4 text-lg font-medium rounded-xl shadow-lg hover:shadow-xl transition-all duration-300"
                  >
                    <LogIn className="w-6 h-6 mr-3" />
                    {t('auth.login')} / {t('auth.register')}
                  </Button>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 max-w-6xl mx-auto">
              {[
                { format: 'duel', title: '攻防对决', desc: '三局两胜，消行攻击对手' },
                { format: 'sprint', title: '竞速对决', desc: '同一序列，先消 20 行' },
                { format: 'score', title: '限时积分对决', desc: '90 秒比分数' },
                { format: 'tour', title: '三项巡回', desc: '三项连战，先胜两场' },
              ].map((item) => (
                <Card
                  key={item.format}
                  className="cursor-pointer border bg-card/70 hover:shadow-lg"
                  onClick={async () => {
                    if (!isAuthenticated) await loginAsGuest();
                    (window as any).aiBattleOptions = { botDifficulty: 'medium', format: item.format };
                    setCurrentView('ai-battle');
                  }}
                >
                  <CardContent className="p-5 space-y-2">
                    <h3 className="text-lg font-bold">{item.title}</h3>
                    <p className="text-sm text-muted-foreground">{item.desc}</p>
                    <p className="text-xs text-muted-foreground">本机陪练，可立即试玩</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Game Modes Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6 max-w-7xl mx-auto">
              <Card className="group hover:shadow-2xl transition-all duration-300 cursor-pointer border-0 bg-card/50 backdrop-blur-sm hover:scale-105" onClick={() => handleGameModeStart('singleplayer', GAME_MODES.find(m => m.id === 'sprint40'))}>
                <CardContent className="p-6 text-center space-y-3">
                  <div className="w-16 h-16 mx-auto bg-game-blue/10 rounded-2xl flex items-center justify-center group-hover:bg-game-blue/20 transition-colors">
                    <Play className="w-8 h-8 text-game-blue" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground mb-1">{t('game.sprint40')}</h3>
                    <p className="text-xs text-muted-foreground">{t('game.singlePlayerDesc')}</p>
                  </div>
                </CardContent>
              </Card>

              <Card className="group hover:shadow-2xl transition-all duration-300 cursor-pointer border-0 bg-card/50 backdrop-blur-sm hover:scale-105" onClick={() => handleGameModeStart('singleplayer', GAME_MODES.find(m => m.id === 'timeAttack2'))}>
                <CardContent className="p-6 text-center space-y-3">
                  <div className="w-16 h-16 mx-auto bg-game-orange/10 rounded-2xl flex items-center justify-center group-hover:bg-game-orange/20 transition-colors">
                    <Trophy className="w-8 h-8 text-game-orange" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground mb-1">{t('game.ultra2min')}</h3>
                    <p className="text-xs text-muted-foreground">{t('game.singlePlayerDesc')}</p>
                  </div>
                </CardContent>
              </Card>

              <Card className="group hover:shadow-2xl transition-all duration-300 cursor-pointer border-0 bg-card/50 backdrop-blur-sm hover:scale-105" onClick={() => handleGameModeStart('singleplayer', GAME_MODES.find(m => m.id === 'endless'))}>
                <CardContent className="p-6 text-center space-y-3">
                  <div className="w-16 h-16 mx-auto bg-game-green/10 rounded-2xl flex items-center justify-center group-hover:bg-game-green/20 transition-colors">
                    <Settings className="w-8 h-8 text-game-green" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground mb-1">{t('game.endless')}</h3>
                    <p className="text-xs text-muted-foreground">{t('game.singlePlayerDesc')}</p>
                  </div>
                </CardContent>
              </Card>

              <Card className={`group hover:shadow-2xl transition-all duration-300 cursor-pointer border-0 bg-card/50 backdrop-blur-sm hover:scale-105 relative ${!isAuthenticated ? 'opacity-75' : ''}`} onClick={() => handleViewChange('practice')}>
                {!isAuthenticated && (
                  <div className="absolute top-2 right-2 bg-amber-500 text-white rounded-full w-6 h-6 flex items-center justify-center shadow-md z-10">
                    <Lock className="w-3 h-3" />
                  </div>
                )}
                <CardContent className="p-6 text-center space-y-3">
                  <div className="w-16 h-16 mx-auto bg-game-cyan/10 rounded-2xl flex items-center justify-center group-hover:bg-game-cyan/20 transition-colors">
                    <GraduationCap className="w-8 h-8 text-game-cyan" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground mb-1">{t('nav.practice')}</h3>
                    <p className="text-xs text-muted-foreground">{t('practice.description')}</p>
                    {!isAuthenticated && (
                      <div className="text-xs text-amber-600 font-medium bg-amber-50 dark:bg-amber-900/30 px-2 py-1 rounded mt-1">
                        {t('common.needLogin')}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className={`group hover:shadow-2xl transition-all duration-300 cursor-pointer border-0 bg-card/50 backdrop-blur-sm hover:scale-105 relative ${!isAuthenticated ? 'opacity-75' : ''}`} onClick={() => handleViewChange('multiplayer')}>
                {!isAuthenticated && (
                  <div className="absolute top-2 right-2 bg-amber-500 text-white rounded-full w-6 h-6 flex items-center justify-center shadow-md z-10">
                    <Lock className="w-3 h-3" />
                  </div>
                )}
                <CardContent className="p-6 text-center space-y-3">
                  <div className="w-16 h-16 mx-auto bg-game-purple/10 rounded-2xl flex items-center justify-center group-hover:bg-game-purple/20 transition-colors">
                    <Users className="w-8 h-8 text-game-purple" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground mb-1">{t('nav.multiplayer')}</h3>
                    <p className="text-xs text-muted-foreground">{t('game.multiPlayerDesc')}</p>
                    {!isAuthenticated && (
                      <div className="text-xs text-amber-600 font-medium bg-amber-50 dark:bg-amber-900/30 px-2 py-1 rounded mt-1">
                        {t('common.needLogin')}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Platform Features */}
            <div className="bg-card/30 backdrop-blur-sm rounded-3xl p-8 md:p-12 border border-border/50">
              <h2 className="text-3xl md:text-4xl font-bold text-center mb-8 bg-game-gradient-primary bg-clip-text text-transparent">
                现有对战能力
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                <div className="text-center space-y-4">
                  <div className="w-16 h-16 mx-auto bg-game-blue/10 rounded-full flex items-center justify-center">
                    <Trophy className="w-8 h-8 text-game-blue" />
                  </div>
                  <h3 className="text-xl font-semibold">落块攻防</h3>
                  <p className="text-muted-foreground">沿用现有棋盘、旋转、Hold 与垃圾行规则</p>
                </div>
                <div className="text-center space-y-4">
                  <div className="w-16 h-16 mx-auto bg-game-orange/10 rounded-full flex items-center justify-center">
                    <Users className="w-8 h-8 text-game-orange" />
                  </div>
                  <h3 className="text-xl font-semibold">房间与排位</h3>
                  <p className="text-muted-foreground">联机入口仍在，需登录并连接现有对战服务</p>
                </div>
                <div className="text-center space-y-4">
                  <div className="w-16 h-16 mx-auto bg-game-green/10 rounded-full flex items-center justify-center">
                    <Play className="w-8 h-8 text-game-green" />
                  </div>
                  <h3 className="text-xl font-semibold">回放系统</h3>
                  <p className="text-muted-foreground">原有回放录制与播放入口保持不变</p>
                </div>
              </div>
            </div>

            {/* Ready to Start */}
            <div className="text-center space-y-6 py-8">
              <h2 className="text-2xl md:text-3xl font-bold">先打一局本机对战</h2>
              <p className="text-lg text-muted-foreground">游客可直接挑战本机陪练。线上房间和排位需要登录，且取决于后端是否可用。</p>
              {!isAuthenticated && (
                <Button 
                  size="lg"
                  onClick={() => setShowAuthModal(true)}
                  className="bg-game-gradient-primary hover:opacity-90 text-white px-10 py-4 text-lg font-medium rounded-xl shadow-lg hover:shadow-xl transition-all duration-300"
                >
                  登录后使用联机功能
                </Button>
              )}
            </div>

            {/* Ad Space */}
            <div className="flex justify-center">
              <AdSpace position="bottom" width={728} height={90} />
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
