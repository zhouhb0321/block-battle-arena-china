import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Play, Trophy, Users, GraduationCap, Settings } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { arenaEvents, difficultyOptions } from '@/battle/events';
import { todayChallengeKey, type BattleDifficulty, type BattleFormat } from '@/battle/formats';
import { readLocalEventRecords } from '@/battle/localEventRecords';

interface ArenaLobbyProps {
  username?: string;
  isAuthenticated: boolean;
  onStartEvent: (format: BattleFormat, difficulty: BattleDifficulty) => void;
  onStartSolo: (modeId: string) => void;
  onOpenPractice: () => void;
  onOpenOnline: () => void;
  onOpenLeaderboard: () => void;
}

const ArenaLobby: React.FC<ArenaLobbyProps> = ({
  username,
  isAuthenticated,
  onStartEvent,
  onStartSolo,
  onOpenPractice,
  onOpenOnline,
  onOpenLeaderboard,
}) => {
  const { t } = useLanguage();
  const [difficulty, setDifficulty] = useState<BattleDifficulty>('medium');
  const records = useMemo(() => readLocalEventRecords(), []);
  const today = todayChallengeKey();

  return (
    <div className="space-y-10 animate-fade-in">
      <div className="text-center space-y-5 py-8">
        <p className="text-sm tracking-[0.3em] text-primary/80">{t('lobby.kicker')}</p>
        <h1 className="text-5xl md:text-7xl font-bold bg-game-gradient-primary bg-clip-text text-transparent">
          {t('game.title')}
        </h1>
        <p className="text-xl md:text-2xl text-foreground/80 max-w-3xl mx-auto leading-relaxed">
          {t('game.description')}
        </p>
        {username && (
          <div className="inline-block px-6 py-3 bg-game-gradient-primary rounded-full text-white font-medium shadow-lg">
            {t('common.welcome')}, {username}!
          </div>
        )}
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Button
            size="lg"
            onClick={() => onStartEvent('duel', difficulty)}
            className="bg-game-gradient-primary hover:opacity-90 text-white px-8 py-4 text-lg font-medium rounded-xl shadow-lg"
          >
            <Play className="w-6 h-6 mr-3" />
            {t('lobby.startWallCup')}
          </Button>
          <Button size="lg" variant="outline" onClick={() => onStartSolo('sprint40')} className="px-8 py-4 text-lg rounded-xl">
            {t('lobby.startSprint')}
          </Button>
        </div>
      </div>

      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">{t('lobby.eventsTitle')}</h2>
          <p className="text-sm text-muted-foreground">{t('lobby.eventsHint')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {difficultyOptions.map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant={difficulty === item.id ? 'default' : 'outline'}
              onClick={() => setDifficulty(item.id)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 max-w-6xl mx-auto">
        {arenaEvents.map((event) => {
          const record = records[event.id];
          return (
            <Card
              key={event.id}
              className={`cursor-pointer border bg-card/80 hover:shadow-lg ${event.featured ? 'ring-1 ring-primary/40' : ''}`}
              onClick={() => onStartEvent(event.id, event.id === 'daily' ? 'medium' : difficulty)}
            >
              <CardContent className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-primary font-medium">{event.cup}</span>
                  <span className="text-xs text-muted-foreground">{event.tag}</span>
                </div>
                <h3 className="text-xl font-bold">{event.title}</h3>
                <p className="text-sm text-muted-foreground">{event.summary}</p>
                {event.id === 'daily' && (
                  <p className="text-xs text-muted-foreground">{t('lobby.dailySeed')} {today}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {record
                    ? t('lobby.record').replace('{plays}', String(record.plays)).replace('{wins}', String(record.wins)).replace('{score}', String(record.bestScore))
                    : event.opponent === 'human' ? t('lobby.playLocal') : t('lobby.playAi')}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="max-w-6xl mx-auto space-y-4">
        <h2 className="text-2xl font-bold">{t('lobby.soloTitle')}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          <Card className="cursor-pointer hover:shadow-lg" onClick={() => onStartSolo('sprint40')}>
            <CardContent className="p-5 text-center space-y-2">
              <Play className="w-7 h-7 mx-auto text-game-blue" />
              <h3 className="font-bold">{t('game.sprint40')}</h3>
            </CardContent>
          </Card>
          <Card className="cursor-pointer hover:shadow-lg" onClick={() => onStartSolo('timeAttack2')}>
            <CardContent className="p-5 text-center space-y-2">
              <Trophy className="w-7 h-7 mx-auto text-game-orange" />
              <h3 className="font-bold">{t('game.ultra2min')}</h3>
            </CardContent>
          </Card>
          <Card className="cursor-pointer hover:shadow-lg" onClick={() => onStartSolo('endless')}>
            <CardContent className="p-5 text-center space-y-2">
              <Settings className="w-7 h-7 mx-auto text-game-green" />
              <h3 className="font-bold">{t('game.endless')}</h3>
            </CardContent>
          </Card>
          <Card className="cursor-pointer hover:shadow-lg" onClick={onOpenPractice}>
            <CardContent className="p-5 text-center space-y-2">
              <GraduationCap className="w-7 h-7 mx-auto text-game-cyan" />
              <h3 className="font-bold">{t('nav.practice')}</h3>
            </CardContent>
          </Card>
          <Card className="cursor-pointer hover:shadow-lg" onClick={onOpenLeaderboard}>
            <CardContent className="p-5 text-center space-y-2">
              <Trophy className="w-7 h-7 mx-auto text-game-purple" />
              <h3 className="font-bold">{t('nav.leaderboard')}</h3>
            </CardContent>
          </Card>
        </div>
        <p className="text-xs text-muted-foreground">{t('lobby.modeListHint')}</p>
      </div>

      <div className="bg-card/30 backdrop-blur-sm rounded-3xl p-8 border border-border/50 max-w-6xl mx-auto">
        <h2 className="text-2xl font-bold text-center mb-6">{t('lobby.onlineTitle')}</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
          <div className="space-y-2">
            <Users className="w-8 h-8 mx-auto text-game-orange" />
            <h3 className="font-semibold">{t('lobby.roomsTitle')}</h3>
            <p className="text-sm text-muted-foreground">{t('lobby.roomsHint')}</p>
          </div>
          <div className="space-y-2">
            <Play className="w-8 h-8 mx-auto text-game-green" />
            <h3 className="font-semibold">{t('lobby.replayTitle')}</h3>
            <p className="text-sm text-muted-foreground">{t('lobby.replayHint')}</p>
          </div>
          <div className="space-y-2">
            <Trophy className="w-8 h-8 mx-auto text-game-blue" />
            <h3 className="font-semibold">{t('lobby.localScoreTitle')}</h3>
            <p className="text-sm text-muted-foreground">{t('lobby.localScoreHint')}</p>
          </div>
        </div>
        <div className="text-center mt-6">
          <Button variant="outline" onClick={onOpenOnline}>
            {isAuthenticated ? t('lobby.openOnline') : t('lobby.loginForOnline')}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ArenaLobby;
