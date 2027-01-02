import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { Check, Star, Zap, Crown, X, RefreshCw, ExternalLink, MailCheck } from 'lucide-react';
import { useModalClose } from '@/hooks/useModalClose';
import { formatCurrencyCents, SUBSCRIPTION_SOURCE_LABELS } from '@/utils/commercialOps';
import { useLanguage } from '@/contexts/LanguageContext';

interface MembershipPlanRow {
  code: string;
  name: string;
  description: string | null;
  tier: string;
  billing_interval: string;
  price_cents: number;
  currency: string;
  stripe_price_id: string | null;
  trial_days: number;
  entitlements: Record<string, unknown> | null;
  sort_order: number;
}

const FALLBACK_PLANS: MembershipPlanRow[] = [
  {
    code: 'basic-monthly',
    name: '基础会员 · 月卡',
    description: '全站免广告、专属方块皮肤、会员徽章、无限改名与 200 好友上限。',
    tier: 'basic',
    billing_interval: 'month',
    price_cents: 250,
    currency: 'USD',
    stripe_price_id: 'price_1T961qF4CYq82E9ikhWvVEsG',
    trial_days: 0,
    entitlements: {
      ad_free: true,
      exclusive_skins: ['tetrio', '3d', 'colorful', 'hui'],
      member_badge: 'basic',
      unlimited_username_change: true,
      friend_limit: 200,
    },
    sort_order: 10,
  },
  {
    code: 'basic-yearly',
    name: '基础会员 · 年卡',
    description: '年付更省 17%，含月卡全部权益并享有 300 好友上限。',
    tier: 'basic',
    billing_interval: 'year',
    price_cents: 2500,
    currency: 'USD',
    stripe_price_id: 'price_1T962NF4CYq82E9iJBFEORiH',
    trial_days: 0,
    entitlements: {
      ad_free: true,
      exclusive_skins: ['tetrio', '3d', 'colorful', 'hui'],
      member_badge: 'basic',
      unlimited_username_change: true,
      friend_limit: 300,
    },
    sort_order: 20,
  },
];

function buildFeatureList(plan: MembershipPlanRow): string[] {
  const ent = plan.entitlements ?? {};
  const list: string[] = [];
  if (ent.ad_free !== false) list.push('全站免广告（大厅/排行榜/结算/个人页零打扰）');
  if (Array.isArray(ent.exclusive_skins) && ent.exclusive_skins.length > 0) {
    list.push(`解锁 ${ent.exclusive_skins.length} 套专属方块皮肤`);
  }
  if (ent.member_badge) {
    list.push(plan.tier === 'vip' ? '专属 VIP 徽章展示' : '专属会员徽章展示');
  }
  if (ent.unlimited_username_change) list.push('无限次修改用户名');
  const friendLimit = Number(ent.friend_limit);
  if (Number.isFinite(friendLimit) && friendLimit > 50) {
    list.push(`好友人数上限提升至 ${friendLimit} 人`);
  }
  if (plan.billing_interval === 'year') {
    list.push('年付相比月付直省 17%');
  }
  if (plan.trial_days > 0) {
    list.push(`含 ${plan.trial_days} 天免费试用期`);
  }
  return list;
}

const INTERVAL_LABEL: Record<string, string> = {
  month: '月',
  year: '年',
  lifetime: '永久',
};

function membershipText(t: (key: string) => string, key: string, fallback: string): string {
  const v = t(`membership.${key}`);
  return v === `membership.${key}` ? fallback : v;
}

const SubscriptionPlans: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useLanguage();
  const { user, subscription, checkSubscription, resendVerificationEmail } = useAuth();
  const [plans, setPlans] = useState<MembershipPlanRow[]>(FALLBACK_PLANS);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [submittingCode, setSubmittingCode] = useState<string | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const { handleOverlayClick, handleContentClick } = useModalClose({
    isOpen: true,
    onClose,
    closeOnEscape: true,
    closeOnOverlayClick: true,
  });

  const emailConfirmed = Boolean(user?.email_confirmed_at);

  useEffect(() => {
    let active = true;
    const loadPlans = async () => {
      setLoadingPlans(true);
      try {
        const { data, error } = await supabase
          .from('membership_plans')
          .select(
            'code, name, description, tier, billing_interval, price_cents, currency, stripe_price_id, trial_days, entitlements, sort_order',
          )
          .eq('is_active', true)
          .order('sort_order', { ascending: true });

        if (!error && data && data.length > 0 && active) {
          setPlans(data as MembershipPlanRow[]);
        }
      } catch (err) {
        console.warn('[SubscriptionPlans] failed to load membership_plans:', err);
      } finally {
        if (active) setLoadingPlans(false);
      }
    };
    void loadPlans();
    return () => {
      active = false;
    };
  }, []);

  const handleManageSubscription = async () => {
    setPortalLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('customer-portal');
      if (error) throw error;
      if (data?.url) {
        window.open(data.url, '_blank', 'noopener,noreferrer');
      } else {
        toast.info('当前会员由线下/人工开通，如需变更请联系管理员');
      }
    } catch (error) {
      console.error('Portal error:', error);
      toast.error('打开 Stripe 账单门户失败，请稍后重试');
    } finally {
      setPortalLoading(false);
    }
  };

  const handleSubscribe = async (plan: MembershipPlanRow) => {
    if (!user || user.isGuest) {
      toast.error('请先注册并登录正式账号后再订阅会员');
      return;
    }
    if (!emailConfirmed) {
      toast.error('请先完成邮箱验证后再发起订阅');
      return;
    }

    setSubmittingCode(plan.code);
    try {
      const { data, error } = await supabase.functions.invoke('create-checkout', {
        body: { planCode: plan.code, planId: plan.code },
      });

      if (error) {
        const msg =
          (data && typeof data.error === 'string' && data.error) ||
          error.message ||
          '发起结账失败，请稍后重试';
        if (data?.code === 'already_subscribed' && data?.canOpenPortal) {
          toast.info(msg);
          await handleManageSubscription();
          return;
        }
        toast.error(msg);
        return;
      }

      if (data?.url) {
        window.open(data.url, '_blank', 'noopener,noreferrer');
        toast.success('已打开 Stripe 安全结账页，完成支付后点击“刷新会员状态”同步');
      }
    } catch (error) {
      console.error('Subscription error:', error);
      toast.error('发起订阅失败，请稍后重试');
    } finally {
      setSubmittingCode(null);
    }
  };

  const handleResendVerification = async () => {
    setResendingEmail(true);
    const { error } = await resendVerificationEmail();
    setResendingEmail(false);
    if (error) {
      toast.error(error.message || '验证邮件发送失败');
    } else {
      toast.success('验证邮件已重新发送，请前往邮箱查收并完成验证');
    }
  };

  const handleRefreshStatus = async () => {
    setRefreshing(true);
    await checkSubscription({ syncWithStripe: true });
    setRefreshing(false);
    toast.success('会员状态已刷新');
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      onClick={handleOverlayClick}
    >
      <div
        className="bg-background rounded-lg shadow-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto border"
        onClick={handleContentClick}
      >
        <div className="p-6 border-b">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold">
                {membershipText(t, 'title', '会员套餐与权益')}
              </h2>
              <p className="text-sm text-muted-foreground mt-1">
                {membershipText(
                  t,
                  'subtitle',
                  '解锁全站免广告、专属方块皮肤、会员徽章及更高好友上限',
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {user && !user.isGuest && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRefreshStatus}
                  disabled={refreshing}
                >
                  <RefreshCw className={`w-4 h-4 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
                  {membershipText(t, 'refresh', '刷新状态')}
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={onClose}>
                <X className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {user && !user.isGuest && !emailConfirmed && (
            <div className="mt-4 p-3 rounded-md bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
                <MailCheck className="w-4 h-4 flex-shrink-0" />
                <span>您的邮箱尚未完成验证，完成验证后即可使用 Stripe 在线订阅。</span>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleResendVerification}
                disabled={resendingEmail}
              >
                {resendingEmail ? '发送中...' : '重发验证邮件'}
              </Button>
            </div>
          )}

          {subscription.subscribed && (
            <div className="mt-4 p-3 rounded-md bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-sm space-y-0.5">
                <div className="font-medium text-emerald-700 dark:text-emerald-300">
                  当前已是有效会员（{subscription.subscription_tier === 'vip' ? 'VIP 会员' : '基础会员'}
                  {subscription.source ? ` · ${SUBSCRIPTION_SOURCE_LABELS[subscription.source] ?? subscription.source}` : ''}）
                </div>
                <div className="text-xs text-muted-foreground">
                  {subscription.subscription_end
                    ? `有效期至：${new Date(subscription.subscription_end).toLocaleString('zh-CN')}`
                    : '永久有效'}
                  {subscription.cancel_at_period_end ? '（已设置到期后不再续费）' : ''}
                </div>
              </div>
              {subscription.source === 'stripe' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleManageSubscription}
                  disabled={portalLoading}
                >
                  <ExternalLink className="w-4 h-4 mr-1.5" />
                  {portalLoading ? '打开中...' : '管理订阅 / 账单'}
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="p-6">
          {loadingPlans ? (
            <div className="py-12 text-center text-muted-foreground">加载套餐中...</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {plans.map((plan) => {
                const isRecommended = plan.billing_interval === 'year';
                const features = buildFeatureList(plan);
                const icon =
                  plan.tier === 'vip' ? (
                    <Crown className="w-6 h-6" />
                  ) : isRecommended ? (
                    <Zap className="w-6 h-6" />
                  ) : (
                    <Star className="w-6 h-6" />
                  );
                const isCurrentPlan =
                  subscription.subscribed && subscription.plan_code === plan.code;

                return (
                  <Card
                    key={plan.code}
                    className={`relative flex flex-col ${isRecommended ? 'ring-2 ring-primary' : ''}`}
                  >
                    {isRecommended && (
                      <Badge className="absolute -top-2.5 left-1/2 -translate-x-1/2">
                        推荐 · 更划算
                      </Badge>
                    )}

                    <CardHeader className="text-center pb-3">
                      <div className="flex justify-center mb-2 text-primary">{icon}</div>
                      <CardTitle className="text-xl">{plan.name}</CardTitle>
                      {plan.description && (
                        <p className="text-xs text-muted-foreground mt-1">{plan.description}</p>
                      )}
                      <div className="text-3xl font-bold pt-2">
                        {formatCurrencyCents(plan.price_cents, plan.currency)}
                        <span className="text-sm font-normal text-muted-foreground">
                          {' '}
                          / {INTERVAL_LABEL[plan.billing_interval] ?? plan.billing_interval}
                        </span>
                      </div>
                      {plan.trial_days > 0 && (
                        <div className="pt-1">
                          <Badge variant="secondary">含 {plan.trial_days} 天免费试用</Badge>
                        </div>
                      )}
                    </CardHeader>

                    <CardContent className="flex-1 flex flex-col justify-between">
                      <ul className="space-y-2.5 mb-6">
                        {features.map((feature, index) => (
                          <li key={index} className="flex items-start text-sm">
                            <Check className="w-4 h-4 text-emerald-500 mr-2 mt-0.5 flex-shrink-0" />
                            <span>{feature}</span>
                          </li>
                        ))}
                      </ul>

                      {subscription.subscribed ? (
                        <Button
                          className="w-full"
                          variant={isCurrentPlan ? 'secondary' : 'outline'}
                          disabled={portalLoading || subscription.source !== 'stripe'}
                          onClick={handleManageSubscription}
                        >
                          {isCurrentPlan
                            ? '当前套餐'
                            : subscription.source === 'stripe'
                              ? '前往账单门户切换套餐'
                              : '已通过线下/官方渠道开通'}
                        </Button>
                      ) : (
                        <Button
                          className="w-full"
                          variant={isRecommended ? 'default' : 'outline'}
                          disabled={
                            submittingCode === plan.code ||
                            !plan.stripe_price_id ||
                            !emailConfirmed
                          }
                          onClick={() => handleSubscribe(plan)}
                        >
                          {submittingCode === plan.code
                            ? '正在跳转结账...'
                            : !plan.stripe_price_id
                              ? '请联系管理员线下开通'
                              : `立即开通 ${plan.name}`}
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          <div className="mt-8 text-center text-xs text-muted-foreground space-y-1.5">
            <p>在线支付由 Stripe 提供安全保障，随时可在账单门户取消自动续费。</p>
            <p>如需微信、支付宝或对公转账开通，请联系官方运营人员录单核销。</p>
            <Button variant="ghost" size="sm" onClick={onClose} className="mt-3">
              关闭
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SubscriptionPlans;
