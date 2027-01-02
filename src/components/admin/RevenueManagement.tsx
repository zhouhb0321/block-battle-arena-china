import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Search,
  DollarSign,
  Users,
  TrendingUp,
  RotateCcw,
  RefreshCw,
  Download,
  Plus,
  Edit3,
  ChevronLeft,
  ChevronRight,
  Lock,
} from 'lucide-react';
import {
  BILLING_CHANNEL_LABELS,
  formatCurrencyCents,
  formatCurrencyMap,
  ORDER_STATUS_LABELS,
  SUBSCRIPTION_SOURCE_LABELS,
} from '@/utils/commercialOps';

interface BillingOverview {
  totalRevenueByCurrency: Record<string, number>;
  monthRevenueByCurrency: Record<string, number>;
  mrrByCurrency: Record<string, number>;
  refundedByCurrency: Record<string, number>;
  activeSubscribers: number;
  totalSubscribers: number;
  expiringIn7Days: number;
  totalOrders: number;
  paidOrders: number;
  refundedOrders: number;
  monthlyTrends: Array<{
    month: string;
    revenueByCurrency: Record<string, number>;
    paidOrderCount: number;
    newSubscribers: number;
    activeSubscribers: number;
  }>;
}

interface MembershipPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  tier: string;
  billing_interval: string;
  price_cents: number;
  currency: string;
  stripe_price_id: string | null;
  stripe_product_id: string | null;
  trial_days: number;
  entitlements: Record<string, unknown> | null;
  is_active: boolean;
  sort_order: number;
}

interface BillingOrderRow {
  id: string;
  order_no: string;
  user_id: string | null;
  username: string | null;
  user_email: string | null;
  plan_code: string | null;
  channel: string;
  amount_cents: number;
  currency: string;
  status: string;
  external_ref: string | null;
  period_start: string | null;
  period_end: string | null;
  operator_username: string | null;
  notes: string | null;
  paid_at: string | null;
  refunded_at: string | null;
  created_at: string;
}

interface SubscriberRow {
  id: string;
  user_id: string | null;
  username: string;
  email: string;
  account_status: string;
  subscribed: boolean;
  status: string;
  plan_code: string | null;
  plan_name: string | null;
  source: string;
  subscription_tier: string;
  subscription_end: string | null;
  cancel_at_period_end: boolean;
  has_stripe_customer: boolean;
  created_at: string;
}

async function invokeAdminBilling<T = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-billing', { body });
  if (error) {
    const serverMsg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : error.message;
    throw new Error(serverMsg || '请求失败');
  }
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: string }).error) {
    throw new Error(String((data as { error: string }).error));
  }
  return data as T;
}

const formatDateTime = (val?: string | null) => {
  if (!val) return '-';
  return new Date(val).toLocaleString('zh-CN');
};

const INTERVAL_LABELS: Record<string, string> = {
  month: '月付',
  year: '年付',
  lifetime: '永久',
};

const RevenueManagement: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManageBilling = hasPermission('billing.manage');

  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [orders, setOrders] = useState<BillingOrderRow[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [subscribers, setSubscribers] = useState<SubscriberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [exportingCsv, setExportingCsv] = useState(false);

  // Order filters
  const [orderSearchInput, setOrderSearchInput] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderChannel, setOrderChannel] = useState('all');
  const [orderStatus, setOrderStatus] = useState('all');
  const [orderDateFrom, setOrderDateFrom] = useState('');
  const [orderDateTo, setOrderDateTo] = useState('');
  const [orderPage, setOrderPage] = useState(1);
  const orderPageSize = 20;

  // Subscriber filters
  const [subSearch, setSubSearch] = useState('');
  const [subStatus, setSubStatus] = useState('all');
  const [subSource, setSubSource] = useState('all');

  // Plan editor dialog
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [editingPlanCode, setEditingPlanCode] = useState<string | null>(null);
  const [planForm, setPlanForm] = useState({
    code: '',
    name: '',
    description: '',
    tier: 'basic',
    billing_interval: 'month',
    priceYuan: '2.50',
    currency: 'USD',
    stripe_price_id: '',
    stripe_product_id: '',
    trial_days: '0',
    friend_limit: '200',
    is_active: true,
    sort_order: '10',
  });
  const [savingPlan, setSavingPlan] = useState(false);

  // Manual order dialog
  const [manualDialogOpen, setManualDialogOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    targetEmail: '',
    planCode: 'basic-monthly',
    channel: 'manual_wechat',
    amountYuan: '18.00',
    currency: 'CNY',
    durationDays: '',
    externalRef: '',
    notes: '',
    extendIfActive: true,
  });
  const [savingManual, setSavingManual] = useState(false);

  // Order status (refund / void) dialog
  const [statusOrderTarget, setStatusOrderTarget] = useState<BillingOrderRow | null>(null);
  const [statusOrderNext, setStatusOrderNext] = useState<'refunded' | 'void'>('refunded');
  const [statusOrderReason, setStatusOrderReason] = useState('');
  const [statusOrderRevoke, setStatusOrderRevoke] = useState(false);
  const [savingOrderStatus, setSavingOrderStatus] = useState(false);

  const loadOverviewAndPlans = useCallback(async () => {
    const [ov, pl] = await Promise.all([
      invokeAdminBilling<BillingOverview>({ action: 'overview' }),
      invokeAdminBilling<{ plans: MembershipPlan[] }>({ action: 'list_plans' }),
    ]);
    setOverview(ov);
    setPlans(pl.plans ?? []);
  }, []);

  const loadOrders = useCallback(async () => {
    const res = await invokeAdminBilling<{
      orders: BillingOrderRow[];
      total: number;
    }>({
      action: 'list_orders',
      search: orderSearch,
      channel: orderChannel,
      status: orderStatus,
      dateFrom: orderDateFrom ? new Date(orderDateFrom).toISOString() : null,
      dateTo: orderDateTo ? new Date(`${orderDateTo}T23:59:59.999Z`).toISOString() : null,
      page: orderPage,
      pageSize: orderPageSize,
    });
    setOrders(res.orders ?? []);
    setOrdersTotal(res.total ?? 0);
  }, [orderSearch, orderChannel, orderStatus, orderDateFrom, orderDateTo, orderPage]);

  const loadSubscribers = useCallback(async () => {
    const res = await invokeAdminBilling<{ subscribers: SubscriberRow[] }>({
      action: 'list_subscribers',
      search: subSearch,
      status: subStatus,
      source: subSource,
    });
    setSubscribers(res.subscribers ?? []);
  }, [subSearch, subStatus, subSource]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.all([loadOverviewAndPlans(), loadOrders(), loadSubscribers()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载财务数据失败');
    } finally {
      setLoading(false);
    }
  }, [loadOverviewAndPlans, loadOrders, loadSubscribers]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const res = await invokeAdminBilling<{
        csv: string;
        filename: string;
        rowCount: number;
      }>({
        action: 'export_orders_csv',
        search: orderSearch,
        channel: orderChannel,
        status: orderStatus,
        dateFrom: orderDateFrom ? new Date(orderDateFrom).toISOString() : null,
        dateTo: orderDateTo ? new Date(`${orderDateTo}T23:59:59.999Z`).toISOString() : null,
      });
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename || 'billing-orders.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`已导出 ${res.rowCount} 条财务订单记录`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出 CSV 失败');
    } finally {
      setExportingCsv(false);
    }
  };

  const openCreatePlan = () => {
    setEditingPlanCode(null);
    setPlanForm({
      code: '',
      name: '',
      description: '',
      tier: 'basic',
      billing_interval: 'month',
      priceYuan: '2.50',
      currency: 'USD',
      stripe_price_id: '',
      stripe_product_id: '',
      trial_days: '0',
      friend_limit: '200',
      is_active: false,
      sort_order: '50',
    });
    setPlanDialogOpen(true);
  };

  const openEditPlan = (p: MembershipPlan) => {
    setEditingPlanCode(p.code);
    const friendLimit =
      p.entitlements && typeof p.entitlements.friend_limit === 'number'
        ? String(p.entitlements.friend_limit)
        : p.tier === 'vip'
          ? '500'
          : '200';
    setPlanForm({
      code: p.code,
      name: p.name,
      description: p.description ?? '',
      tier: p.tier,
      billing_interval: p.billing_interval,
      priceYuan: (p.price_cents / 100).toFixed(2),
      currency: p.currency,
      stripe_price_id: p.stripe_price_id ?? '',
      stripe_product_id: p.stripe_product_id ?? '',
      trial_days: String(p.trial_days ?? 0),
      friend_limit: friendLimit,
      is_active: p.is_active,
      sort_order: String(p.sort_order ?? 0),
    });
    setPlanDialogOpen(true);
  };

  const handleSavePlan = async () => {
    setSavingPlan(true);
    try {
      const existing = plans.find((p) => p.code === planForm.code);
      const nextEntitlements = {
        ad_free: true,
        exclusive_skins: ['tetrio', '3d', 'colorful', 'hui'],
        member_badge: planForm.tier,
        unlimited_username_change: true,
        exclusive_events: true,
        ...(existing?.entitlements ?? {}),
        friend_limit: Math.max(50, Math.round(Number(planForm.friend_limit) || 200)),
      };

      await invokeAdminBilling({
        action: 'upsert_plan',
        code: planForm.code,
        name: planForm.name,
        description: planForm.description,
        tier: planForm.tier,
        billing_interval: planForm.billing_interval,
        price_cents: Math.max(0, Math.round((Number(planForm.priceYuan) || 0) * 100)),
        currency: planForm.currency,
        stripe_price_id: planForm.stripe_price_id || null,
        stripe_product_id: planForm.stripe_product_id || null,
        trial_days: Math.max(0, Math.round(Number(planForm.trial_days) || 0)),
        entitlements: nextEntitlements,
        is_active: planForm.is_active,
        sort_order: Math.round(Number(planForm.sort_order) || 0),
      });
      toast.success('会员套餐已保存');
      setPlanDialogOpen(false);
      await loadOverviewAndPlans();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存套餐失败');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleSaveManualOrder = async () => {
    setSavingManual(true);
    try {
      const amountCents = Math.max(0, Math.round((Number(manualForm.amountYuan) || 0) * 100));
      await invokeAdminBilling({
        action: 'create_manual_order',
        targetEmail: manualForm.targetEmail.trim(),
        planCode: manualForm.planCode,
        channel: manualForm.channel,
        amountCents,
        currency: manualForm.currency,
        durationDays: manualForm.durationDays ? Number(manualForm.durationDays) : null,
        externalRef: manualForm.externalRef.trim() || null,
        notes: manualForm.notes.trim() || null,
        extendIfActive: manualForm.extendIfActive,
      });
      toast.success('手工订单已入账并同步开通/顺延会员');
      setManualDialogOpen(false);
      setManualForm((prev) => ({ ...prev, targetEmail: '', externalRef: '', notes: '' }));
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '手工录单失败');
    } finally {
      setSavingManual(false);
    }
  };

  const handleUpdateOrderStatus = async () => {
    if (!statusOrderTarget) return;
    setSavingOrderStatus(true);
    try {
      await invokeAdminBilling({
        action: 'update_order_status',
        orderId: statusOrderTarget.id,
        status: statusOrderNext,
        reason: statusOrderReason.trim() || null,
        revokeMembership: statusOrderRevoke,
      });
      toast.success(`订单 ${statusOrderTarget.order_no} 状态已更新`);
      setStatusOrderTarget(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新订单状态失败');
    } finally {
      setSavingOrderStatus(false);
    }
  };

  const totalRevLines = formatCurrencyMap(overview?.totalRevenueByCurrency);
  const monthRevLines = formatCurrencyMap(overview?.monthRevenueByCurrency);
  const mrrLines = formatCurrencyMap(overview?.mrrByCurrency);
  const refundLines = formatCurrencyMap(overview?.refundedByCurrency);
  const orderTotalPages = Math.max(1, Math.ceil(ordersTotal / orderPageSize));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            会员费体系与财务台账
            {!canManageBilling && (
              <Badge variant="outline" className="text-xs font-normal">
                <Lock className="w-3 h-3 mr-1" />
                财务只读视角
              </Badge>
            )}
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            聚合 Stripe Webhook 实付账单与微信/支付宝/对公转账/赠予手工台账，按币种独立核算
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canManageBilling && (
            <Button size="sm" onClick={() => setManualDialogOpen(true)}>
              <Plus className="w-4 h-4 mr-1.5" />
              手工录单 / 核销
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </Button>
        </div>
      </div>

      {/* Real KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>累计实收营收</span>
              <DollarSign className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="mt-2 space-y-0.5">
              {totalRevLines.length === 0 ? (
                <div className="text-xl font-bold">$0.00</div>
              ) : (
                totalRevLines.map((line) => (
                  <div key={line} className="text-lg font-bold">
                    {line}
                  </div>
                ))
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              已实收 {overview?.paidOrders ?? 0} 笔 / 共 {overview?.totalOrders ?? 0} 笔订单
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>本月实收 / 估算 MRR</span>
              <TrendingUp className="w-4 h-4 text-blue-500" />
            </div>
            <div className="mt-2 space-y-0.5">
              {monthRevLines.length === 0 ? (
                <div className="text-xl font-bold">$0.00</div>
              ) : (
                monthRevLines.map((line) => (
                  <div key={line} className="text-lg font-bold">
                    {line}
                  </div>
                ))
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              MRR：{mrrLines.length > 0 ? mrrLines.join(' · ') : '$0.00'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>活跃付费会员</span>
              <Users className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl font-bold mt-2">{overview?.activeSubscribers ?? 0}</div>
            <p className="text-xs text-muted-foreground mt-1">
              7 天内到期：{overview?.expiringIn7Days ?? 0} 人 · 历史累计 {overview?.totalSubscribers ?? 0} 人
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>累计退款额</span>
              <RotateCcw className="w-4 h-4 text-amber-500" />
            </div>
            <div className="mt-2 space-y-0.5">
              {refundLines.length === 0 ? (
                <div className="text-xl font-bold">$0.00</div>
              ) : (
                refundLines.map((line) => (
                  <div key={line} className="text-lg font-bold text-amber-600">
                    {line}
                  </div>
                ))
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              退款订单：{overview?.refundedOrders ?? 0} 笔
            </p>
          </CardContent>
        </Card>
      </div>

      {/* 3 Sub-Tabs */}
      <Tabs defaultValue="orders" className="space-y-4">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="orders">订单与财务台账</TabsTrigger>
          <TabsTrigger value="plans">套餐定价管理</TabsTrigger>
          <TabsTrigger value="subscribers">订阅会员与月度趋势</TabsTrigger>
        </TabsList>

        {/* Sub-Tab 1: Orders Ledger */}
        <TabsContent value="orders" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <CardTitle className="text-base">财务订单明细 ({ordersTotal})</CardTitle>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleExportCsv()}
                    disabled={exportingCsv}
                  >
                    <Download className="w-4 h-4 mr-1.5" />
                    {exportingCsv ? '导出中...' : '导出 CSV'}
                  </Button>
                  {canManageBilling && (
                    <Button size="sm" onClick={() => setManualDialogOpen(true)}>
                      <Plus className="w-4 h-4 mr-1.5" />
                      手工录单
                    </Button>
                  )}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setOrderPage(1);
                  setOrderSearch(orderSearchInput.trim());
                }}
                className="grid grid-cols-1 md:grid-cols-6 gap-2.5 mt-3"
              >
                <div className="md:col-span-2 relative flex gap-1.5">
                  <div className="relative flex-1">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="搜索订单号/流水号/用户邮箱..."
                      value={orderSearchInput}
                      onChange={(e) => setOrderSearchInput(e.target.value)}
                      className="pl-8"
                    />
                  </div>
                  <Button type="submit" size="sm" variant="secondary">
                    筛选
                  </Button>
                </div>

                <Select
                  value={orderChannel}
                  onValueChange={(v) => {
                    setOrderChannel(v);
                    setOrderPage(1);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="收款渠道" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部渠道</SelectItem>
                    <SelectItem value="stripe">Stripe 在线</SelectItem>
                    <SelectItem value="manual_wechat">微信转账</SelectItem>
                    <SelectItem value="manual_alipay">支付宝转账</SelectItem>
                    <SelectItem value="manual_bank">对公转账</SelectItem>
                    <SelectItem value="comp">官方赠予</SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={orderStatus}
                  onValueChange={(v) => {
                    setOrderStatus(v);
                    setOrderPage(1);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="订单状态" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部状态</SelectItem>
                    <SelectItem value="paid">已实收</SelectItem>
                    <SelectItem value="pending">待支付</SelectItem>
                    <SelectItem value="refunded">已退款</SelectItem>
                    <SelectItem value="failed">支付失败</SelectItem>
                    <SelectItem value="void">已作废</SelectItem>
                  </SelectContent>
                </Select>

                <Input
                  type="date"
                  value={orderDateFrom}
                  onChange={(e) => {
                    setOrderDateFrom(e.target.value);
                    setOrderPage(1);
                  }}
                  title="起始日期"
                />
                <Input
                  type="date"
                  value={orderDateTo}
                  onChange={(e) => {
                    setOrderDateTo(e.target.value);
                    setOrderPage(1);
                  }}
                  title="截止日期"
                />
              </form>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>订单号 / 外部流水</TableHead>
                      <TableHead>用户</TableHead>
                      <TableHead>套餐与渠道</TableHead>
                      <TableHead>金额</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>支付 / 周期</TableHead>
                      <TableHead>操作员 / 备注</TableHead>
                      {canManageBilling && <TableHead className="text-right">操作</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={canManageBilling ? 8 : 7}
                          className="text-center py-8 text-muted-foreground"
                        >
                          暂无符合条件的订单记录
                        </TableCell>
                      </TableRow>
                    ) : (
                      orders.map((o) => (
                        <TableRow key={o.id}>
                          <TableCell className="text-xs">
                            <div className="font-mono font-medium">{o.order_no}</div>
                            {o.external_ref && (
                              <div className="text-muted-foreground truncate max-w-[160px]" title={o.external_ref}>
                                {o.external_ref}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="font-medium">{o.username || '-'}</div>
                            <div className="text-muted-foreground">{o.user_email || '-'}</div>
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="font-medium">{o.plan_code || '-'}</div>
                            <Badge variant="outline" className="text-[10px] mt-0.5">
                              {BILLING_CHANNEL_LABELS[o.channel] ?? o.channel}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-semibold text-sm">
                            {formatCurrencyCents(o.amount_cents, o.currency)}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                o.status === 'paid'
                                  ? 'default'
                                  : o.status === 'refunded' || o.status === 'failed'
                                    ? 'destructive'
                                    : 'secondary'
                              }
                            >
                              {ORDER_STATUS_LABELS[o.status] ?? o.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            <div>{formatDateTime(o.paid_at || o.created_at)}</div>
                            {o.period_end && (
                              <div className="text-[11px]">至 {new Date(o.period_end).toLocaleDateString('zh-CN')}</div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground max-w-[180px]">
                            <div>{o.operator_username || (o.channel === 'stripe' ? 'Stripe Webhook' : '-')}</div>
                            {o.notes && (
                              <div className="truncate" title={o.notes}>
                                {o.notes}
                              </div>
                            )}
                          </TableCell>
                          {canManageBilling && (
                            <TableCell className="text-right">
                              {o.status === 'paid' || o.status === 'pending' ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setStatusOrderTarget(o);
                                    setStatusOrderNext(o.status === 'paid' ? 'refunded' : 'void');
                                    setStatusOrderReason('');
                                    setStatusOrderRevoke(false);
                                  }}
                                >
                                  退款 / 作废
                                </Button>
                              ) : (
                                <span className="text-xs text-muted-foreground">-</span>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              <div className="flex items-center justify-between mt-4 text-xs text-muted-foreground">
                <span>
                  第 {orderPage} / {orderTotalPages} 页（共 {ordersTotal} 条）
                </span>
                <div className="flex gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={orderPage <= 1}
                    onClick={() => setOrderPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={orderPage >= orderTotalPages}
                    onClick={() => setOrderPage((p) => Math.min(orderTotalPages, p + 1))}
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Sub-Tab 2: Membership Plans */}
        <TabsContent value="plans" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">会员套餐与定价配置</CardTitle>
                {canManageBilling && (
                  <Button size="sm" onClick={openCreatePlan}>
                    <Plus className="w-4 h-4 mr-1.5" />
                    新增套餐
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>编码 / 名称</TableHead>
                      <TableHead>档位 / 周期</TableHead>
                      <TableHead>定价</TableHead>
                      <TableHead>试用天数</TableHead>
                      <TableHead>Stripe Price / Product</TableHead>
                      <TableHead>上架状态</TableHead>
                      {canManageBilling && <TableHead className="text-right">操作</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {plans.map((p) => (
                      <TableRow key={p.code}>
                        <TableCell>
                          <div className="font-medium">{p.name}</div>
                          <div className="text-xs font-mono text-muted-foreground">{p.code}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={p.tier === 'vip' ? 'default' : 'outline'}>
                            {p.tier.toUpperCase()}
                          </Badge>{' '}
                          <span className="text-xs text-muted-foreground">
                            {INTERVAL_LABELS[p.billing_interval] ?? p.billing_interval}
                          </span>
                        </TableCell>
                        <TableCell className="font-semibold">
                          {formatCurrencyCents(p.price_cents, p.currency)}
                        </TableCell>
                        <TableCell className="text-sm">
                          {p.trial_days > 0 ? `${p.trial_days} 天` : '无试用 (0)'}
                        </TableCell>
                        <TableCell className="text-xs font-mono text-muted-foreground">
                          <div>{p.stripe_price_id || '未配置 Price ID'}</div>
                          {p.stripe_product_id && <div className="opacity-75">{p.stripe_product_id}</div>}
                        </TableCell>
                        <TableCell>
                          <Badge variant={p.is_active ? 'default' : 'secondary'}>
                            {p.is_active ? '已上架' : '未上架'}
                          </Badge>
                        </TableCell>
                        {canManageBilling && (
                          <TableCell className="text-right">
                            <Button variant="outline" size="sm" onClick={() => openEditPlan(p)}>
                              <Edit3 className="w-3.5 h-3.5 mr-1" />
                              编辑
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Sub-Tab 3: Subscribers & Monthly Trends */}
        <TabsContent value="subscribers" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">订阅会员列表 ({subscribers.length})</CardTitle>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mt-3">
                <div className="md:col-span-2 relative">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="搜索用户名、邮箱或套餐编码..."
                    value={subSearch}
                    onChange={(e) => setSubSearch(e.target.value)}
                    className="pl-8"
                  />
                </div>
                <Select value={subStatus} onValueChange={setSubStatus}>
                  <SelectTrigger>
                    <SelectValue placeholder="订阅状态" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部状态</SelectItem>
                    <SelectItem value="active">仅有效会员</SelectItem>
                    <SelectItem value="inactive">已失效 / 取消</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={subSource} onValueChange={setSubSource}>
                  <SelectTrigger>
                    <SelectValue placeholder="来源渠道" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部来源</SelectItem>
                    <SelectItem value="stripe">Stripe 订阅</SelectItem>
                    <SelectItem value="manual">线下手工录单</SelectItem>
                    <SelectItem value="voucher">官方赠予</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>用户</TableHead>
                      <TableHead>套餐与来源</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>到期时间</TableHead>
                      <TableHead>创建时间</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {subscribers.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-6 text-muted-foreground">
                          暂无订阅会员记录
                        </TableCell>
                      </TableRow>
                    ) : (
                      subscribers.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="text-xs">
                            <div className="font-medium">{s.username}</div>
                            <div className="text-muted-foreground">{s.email}</div>
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="font-medium">
                              {s.plan_name || s.subscription_tier}
                            </div>
                            <Badge variant="outline" className="text-[10px] mt-0.5">
                              {SUBSCRIPTION_SOURCE_LABELS[s.source] ?? s.source}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant={s.subscribed ? 'default' : 'secondary'}>
                              {s.subscribed ? '有效' : s.status}
                            </Badge>
                            {s.cancel_at_period_end && (
                              <span className="text-[11px] text-amber-600 ml-1.5">到期不续</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {formatDateTime(s.subscription_end)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {formatDateTime(s.created_at)}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">近 12 个月营收与订阅趋势</CardTitle>
            </CardHeader>
            <CardContent>
              {!overview?.monthlyTrends?.length ? (
                <p className="text-sm text-muted-foreground">暂无月度趋势数据</p>
              ) : (
                <div className="rounded-md border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>月份</TableHead>
                        <TableHead>实收金额（按币种）</TableHead>
                        <TableHead>成交笔数</TableHead>
                        <TableHead>新增订阅</TableHead>
                        <TableHead>月末活跃会员</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {overview.monthlyTrends.map((m) => {
                        const rev = formatCurrencyMap(m.revenueByCurrency);
                        return (
                          <TableRow key={m.month}>
                            <TableCell className="font-mono font-medium">{m.month}</TableCell>
                            <TableCell className="text-sm font-semibold">
                              {rev.length > 0 ? rev.join(' · ') : '$0.00'}
                            </TableCell>
                            <TableCell>{m.paidOrderCount}</TableCell>
                            <TableCell>{m.newSubscribers}</TableCell>
                            <TableCell>{m.activeSubscribers}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Edit / Create Plan Dialog */}
      <Dialog open={planDialogOpen} onOpenChange={setPlanDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingPlanCode ? `编辑套餐 · ${editingPlanCode}` : '新增会员套餐'}</DialogTitle>
            <DialogDescription>
              `trial_days` 为 0 时前台不展示任何免费试用文案；在线支付需配置有效 Stripe Price ID。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>套餐编码</Label>
                <Input
                  disabled={!!editingPlanCode}
                  placeholder="如 basic-monthly"
                  value={planForm.code}
                  onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>套餐名称</Label>
                <Input
                  placeholder="基础会员 · 月卡"
                  value={planForm.name}
                  onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>简介说明</Label>
              <Textarea
                rows={2}
                value={planForm.description}
                onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label>档位</Label>
                <Select
                  value={planForm.tier}
                  onValueChange={(v) => setPlanForm({ ...planForm, tier: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="basic">Basic</SelectItem>
                    <SelectItem value="vip">VIP</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>计费周期</Label>
                <Select
                  value={planForm.billing_interval}
                  onValueChange={(v) => setPlanForm({ ...planForm, billing_interval: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="month">月付</SelectItem>
                    <SelectItem value="year">年付</SelectItem>
                    <SelectItem value="lifetime">永久</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>币种</Label>
                <Select
                  value={planForm.currency}
                  onValueChange={(v) => setPlanForm({ ...planForm, currency: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="USD">USD</SelectItem>
                    <SelectItem value="CNY">CNY</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label>售价（元/美元）</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={planForm.priceYuan}
                  onChange={(e) => setPlanForm({ ...planForm, priceYuan: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>试用天数</Label>
                <Input
                  type="number"
                  min="0"
                  max="90"
                  value={planForm.trial_days}
                  onChange={(e) => setPlanForm({ ...planForm, trial_days: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>好友上限</Label>
                <Input
                  type="number"
                  min="50"
                  value={planForm.friend_limit}
                  onChange={(e) => setPlanForm({ ...planForm, friend_limit: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Stripe Price ID</Label>
                <Input
                  placeholder="price_..."
                  value={planForm.stripe_price_id}
                  onChange={(e) => setPlanForm({ ...planForm, stripe_price_id: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Stripe Product ID</Label>
                <Input
                  placeholder="prod_..."
                  value={planForm.stripe_product_id}
                  onChange={(e) => setPlanForm({ ...planForm, stripe_product_id: e.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t">
              <div>
                <Label>前台可见 / 上架销售</Label>
                <p className="text-xs text-muted-foreground">关闭后仅在后台保留，用户端不展示</p>
              </div>
              <Switch
                checked={planForm.is_active}
                onCheckedChange={(checked) => setPlanForm({ ...planForm, is_active: checked })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPlanDialogOpen(false)}>
              取消
            </Button>
            <Button onClick={() => void handleSavePlan()} disabled={savingPlan}>
              {savingPlan ? '保存中...' : '保存套餐'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manual Order Entry Dialog */}
      <Dialog open={manualDialogOpen} onOpenChange={setManualDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>手工录单与线下核销</DialogTitle>
            <DialogDescription>
              适用于微信、支付宝、对公转账及官方赠予；入账后自动写入 `billing_orders` 并开通/顺延会员。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label>用户邮箱</Label>
              <Input
                type="email"
                placeholder="输入注册邮箱..."
                value={manualForm.targetEmail}
                onChange={(e) => setManualForm({ ...manualForm, targetEmail: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>开通套餐</Label>
                <Select
                  value={manualForm.planCode}
                  onValueChange={(v) => setManualForm({ ...manualForm, planCode: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {plans.map((p) => (
                      <SelectItem key={p.code} value={p.code}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>收款渠道</Label>
                <Select
                  value={manualForm.channel}
                  onValueChange={(v) =>
                    setManualForm({
                      ...manualForm,
                      channel: v,
                      amountYuan: v === 'comp' ? '0' : manualForm.amountYuan,
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="manual_wechat">微信转账</SelectItem>
                    <SelectItem value="manual_alipay">支付宝转账</SelectItem>
                    <SelectItem value="manual_bank">对公转账</SelectItem>
                    <SelectItem value="comp">官方赠予</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label>实付金额（元）</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={manualForm.amountYuan}
                  onChange={(e) => setManualForm({ ...manualForm, amountYuan: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>币种</Label>
                <Select
                  value={manualForm.currency}
                  onValueChange={(v) => setManualForm({ ...manualForm, currency: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CNY">CNY</SelectItem>
                    <SelectItem value="USD">USD</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>有效天数（选填）</Label>
                <Input
                  type="number"
                  min="1"
                  max="3650"
                  placeholder="默认按套餐"
                  value={manualForm.durationDays}
                  onChange={(e) => setManualForm({ ...manualForm, durationDays: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>外部交易流水号（选填，同渠道唯一）</Label>
              <Input
                placeholder="微信/支付宝订单号或银行回单号"
                value={manualForm.externalRef}
                onChange={(e) => setManualForm({ ...manualForm, externalRef: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>备注</Label>
              <Textarea
                rows={2}
                placeholder="线下收款核销说明..."
                value={manualForm.notes}
                onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
              />
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="extend-if-active"
                checked={manualForm.extendIfActive}
                onCheckedChange={(checked) =>
                  setManualForm({ ...manualForm, extendIfActive: Boolean(checked) })
                }
              />
              <Label htmlFor="extend-if-active" className="text-sm font-normal">
                若用户当前已是有效会员，则在原到期日基础上顺延
              </Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManualDialogOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => void handleSaveManualOrder()}
              disabled={savingManual || !manualForm.targetEmail.trim()}
            >
              {savingManual ? '入账中...' : '确认录单并开通'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Refund / Void Order Dialog */}
      <Dialog
        open={!!statusOrderTarget}
        onOpenChange={(open) => !open && setStatusOrderTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>订单退款 / 作废 · {statusOrderTarget?.order_no}</DialogTitle>
            <DialogDescription>
              操作会记录财务备注并写入管理员审计日志。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label>目标状态</Label>
              <Select
                value={statusOrderNext}
                onValueChange={(v) => setStatusOrderNext(v as 'refunded' | 'void')}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="refunded">已退款（refunded）</SelectItem>
                  <SelectItem value="void">已作废（void）</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>处理原因</Label>
              <Textarea
                rows={2}
                placeholder="填写退款或作废说明..."
                value={statusOrderReason}
                onChange={(e) => setStatusOrderReason(e.target.value)}
              />
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="revoke-on-refund"
                checked={statusOrderRevoke}
                onCheckedChange={(checked) => setStatusOrderRevoke(Boolean(checked))}
              />
              <Label htmlFor="revoke-on-refund" className="text-sm font-normal">
                同步撤销该用户当前的有效会员权益
              </Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusOrderTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleUpdateOrderStatus()}
              disabled={savingOrderStatus}
            >
              {savingOrderStatus ? '更新中...' : '确认提交'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default RevenueManagement;
