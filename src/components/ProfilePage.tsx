import React, { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { ArrowLeft, Trophy, Gamepad2, Target, TrendingUp, Clock, CreditCard } from 'lucide-react';
import MemberBadge from '@/components/MemberBadge';
import AdSpace from '@/components/AdSpace';
import SubscriptionPlans from '@/components/SubscriptionPlans';

interface ProfileStats {
  username: string;
  avatar_url: string | null;
  user_type: string | null;
  games_played: number;
  games_won: number;
  total_lines: number;
  total_score: number;
  best_pps: number;
  best_apm: number;
  rating: number;
  rank: string;
}

interface RecentReplay {
  id: string;
  game_mode: string;
  final_score: number;
  final_lines: number;
  duration_seconds: number;
  pps: number;
  apm: number;
  created_at: string;
}

const ProfilePage: React.FC<{ onBack: () => void; onOpenReplay?: (id: string) => void }> = ({ onBack, onOpenReplay }) => {
  const { user, subscription, entitlements } = useAuth();
  const { t } = useLanguage();
  const [profile, setProfile] = useState<ProfileStats | null>(null);
  const [replays, setReplays] = useState<RecentReplay[]>([]);
  const [loading, setLoading] = useState(true);
  const [showMembership, setShowMembership] = useState(false);

  useEffect(() => {
    if (!user || user.isGuest) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [profileResult, replayResult] = await Promise.all([
          supabase
            .from('user_profiles')
            .select('username, avatar_url, user_type, games_played, games_won, total_lines, total_score, best_pps, best_apm, rating, rank')
            .eq('id', user.id)
            .maybeSingle(),
          supabase
            .from('compressed_replays')
            .select('id, game_mode, final_score, final_lines, duration_seconds, pps, apm, created_at')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
            .limit(10),
        ]);
        if (cancelled) return;
        if (profileResult.data) {
          const p = profileResult.data as any;
          setProfile({
            username: p.username || user.username || 'Player',
            avatar_url: p.avatar_url || null,
            user_type: p.user_type || null,
            games_played: Number(p.games_played || 0),
            games_won: Number(p.games_won || 0),
            total_lines: Number(p.total_lines || 0),
            total_score: Number(p.total_score || 0),
            best_pps: Number(p.best_pps || 0),
            best_apm: Number(p.best_apm || 0),
            rating: Number(p.rating || 1500),
            rank: p.rank || 'gold',
          });
        } else {
          setProfile({
            username: user.username || 'Player',
            avatar_url: null,
            user_type: null,
            games_played: 0,
            games_won: 0,
            total_lines: 0,
            total_score: 0,
            best_pps: 0,
            best_apm: 0,
            rating: 1500,
            rank: 'gold',
          });
        }
        setReplays((replayResult.data as RecentReplay[]) || []);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  if (!user || user.isGuest) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center space-y-4">
        <h2 className="text-2xl font-bold">{t('nav.profile')}</h2>
        <p className="text-muted-foreground">{t('profile.loginRequired')}</p>
        <Button onClick={onBack}>{t('common.backToHome')}</Button>
      </div>
    );
  }

  if (loading) {
    return <div className="max-w-4xl mx-auto p-8 text-center">{t('common.loading')}</div>;
  }

  const winRate = profile && profile.games_played > 0
    ? Math.round((profile.games_won / profile.games_played) * 100)
    : 0;

  const membershipEndLabel = subscription.subscription_end
    ? new Date(subscription.subscription_end).toLocaleString('zh-CN')
    : null;

  return (
    <div className="max-w-5xl mx-auto p-4 space-y-6">
      {showMembership && <SubscriptionPlans onClose={() => setShowMembership(false)} />}
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={onBack}><ArrowLeft className="w-4 h-4 mr-2" />{t('common.back')}</Button>
        <h1 className="text-3xl font-bold">{t('nav.profile')}</h1>
      </div>

      <Card>
        <CardContent className="p-6 flex flex-col md:flex-row gap-6 items-center">
          <Avatar className="w-24 h-24">
            <AvatarImage src={profile?.avatar_url || undefined} />
            <AvatarFallback className="text-3xl">{(profile?.username || 'P').slice(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="flex-1 space-y-2 text-center md:text-left">
            <h2 className="text-2xl font-bold">{profile?.username}</h2>
            <div className="flex flex-wrap gap-2 justify-center md:justify-start items-center">
              <Badge variant="secondary">{profile?.rank}</Badge>
              <MemberBadge entitlements={entitlements} />
              {profile?.user_type && !entitlements.isMember && (
                <Badge variant="outline">{profile.user_type}</Badge>
              )}
            </div>
            {entitlements.isMember && membershipEndLabel && (
              <p className="text-xs text-muted-foreground">
                会员有效期至 {membershipEndLabel}
                {subscription.cancel_at_period_end ? '（到期后不再续费）' : ''}
              </p>
            )}
            {!entitlements.isMember && (
              <Button variant="outline" size="sm" className="mt-1" onClick={() => setShowMembership(true)}>
                <CreditCard className="w-4 h-4 mr-2" />
                开通会员
              </Button>
            )}
          </div>
          <div className="text-center">
            <div className="text-3xl font-bold">{profile?.rating}</div>
            <div className="text-sm text-muted-foreground">Rating</div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card><CardContent className="pt-4"><div className="flex items-center gap-2 text-muted-foreground"><Gamepad2 className="w-4 h-4" />{t('profile.games')}</div><div className="text-2xl font-bold">{profile?.games_played ?? 0}</div></CardContent></Card>
        <Card><CardContent className="pt-4"><div className="flex items-center gap-2 text-muted-foreground"><Trophy className="w-4 h-4" />{t('profile.won')}</div><div className="text-2xl font-bold">{profile?.games_won ?? 0}</div><div className="text-xs text-muted-foreground">{winRate}%</div></CardContent></Card>
        <Card><CardContent className="pt-4"><div className="flex items-center gap-2 text-muted-foreground"><Target className="w-4 h-4" />Lines</div><div className="text-2xl font-bold">{profile?.total_lines ?? 0}</div></CardContent></Card>
        <Card><CardContent className="pt-4"><div className="flex items-center gap-2 text-muted-foreground"><TrendingUp className="w-4 h-4" />Best PPS</div><div className="text-2xl font-bold">{(profile?.best_pps ?? 0).toFixed(2)}</div><div className="text-xs text-muted-foreground">APM {(profile?.best_apm ?? 0).toFixed(1)}</div></CardContent></Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Clock className="w-4 h-4" />{t('profile.recentGames')}</CardTitle></CardHeader>
        <CardContent>
          {replays.length === 0 ? (
            <p className="text-muted-foreground text-center py-4">{t('profile.noGames')}</p>
          ) : (
            <div className="space-y-2">
              {replays.map(replay => (
                <button
                  key={replay.id}
                  onClick={() => onOpenReplay?.(replay.id)}
                  className="w-full flex items-center justify-between p-3 rounded border hover:bg-accent/50 text-left"
                >
                  <div>
                    <div className="font-medium">{replay.game_mode}</div>
                    <div className="text-xs text-muted-foreground">{new Date(replay.created_at).toLocaleString()}</div>
                  </div>
                  <div className="text-right text-sm">
                    <div>{replay.final_score} pts · {replay.final_lines} lines</div>
                    <div className="text-muted-foreground">{replay.duration_seconds}s · PPS {Number(replay.pps).toFixed(2)}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <span className="sr-only">个人页赞助展示位</span>
      <div id="profile-ad-slot" className="flex justify-center">
        <AdSpace slotCode="profile_banner" className="w-full" />
      </div>
    </div>
  );
};

export default ProfilePage;