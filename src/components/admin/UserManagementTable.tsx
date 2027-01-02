import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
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
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Users,
  ShieldCheck,
  Ban,
  Crown,
  History,
  CheckCircle2,
  XCircle,
  Trophy,
} from 'lucide-react';
import {
  ACCOUNT_STATUS_LABELS,
  ALL_APP_ROLES,
  APP_ROLE_DESCRIPTIONS,
  APP_ROLE_LABELS,
  BILLING_CHANNEL_LABELS,
  formatCurrencyCents,
  ORDER_STATUS_LABELS,
  SUBSCRIPTION_SOURCE_LABELS,
  type AppRole,
} from '@/utils/commercialOps';

interface AdminUserRow {
  id: string;
  username: string;
  email: string;
  avatar_url?: string | null;
  rating: number;
  rank: string;
  games_played: number;
  games_won: number;
  user_type: string | null;
  friend_limit: number | null;
  account_status: string;
  banned_until: string | null;
  ban_reason: string | null;
  last_seen_at: string | null;
  created_at: string;
  email_confirmed_at: string | null;
  last_sign_in_at: string | null;
  roles: string[];
  subscription_tier: string;
  subscription: {
    subscribed: boolean;
    status: string;
    plan_code: string | null;
    source: string | null;
    subscription_tier: string;
    subscription_end: string | null;
    cancel_at_period_end: boolean;
    has_stripe_customer: boolean;
  };
}

interface PlanOption {
  code: string;
  name: string;
  tier: string;
  billing_interval: string;
  price_cents: number;
  currency: string;
}

interface UserHistoryData {
  orders: Array<{
    id: string;
    order_no: string;
    plan_code: string | null;
    channel: string;
    amount_cents: number;
    currency: string;
    status: string;
    period_end: string | null;
    notes: string | null;
    created_at: string;
  }>;
  auditLogs: Array<{
    id: string;
    action_type: string;
    details: Record<string, unknown> | null;
    created_at: string;
  }>;
  canViewBilling: boolean;
  canViewAudit: boolean;
}

async function invokeAdminUsers<T = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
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

const formatDateTime = (value?: string | null) => {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN');
};

const UserManagementTable: React.FC = () => {
  const { user: currentUser, hasPermission } = useAuth();
  const canManageUsers = hasPermission('users.manage');
  const canManageRoles =
    hasPermission('roles.manage') && Boolean(currentUser?.roles?.includes('admin'));
  const canGrantMembership = hasPermission('membership.grant');

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({
    totalUsers: 0,
    activeMembers: 0,
    bannedUsers: 0,
    staffCount: 0,
  });
  const [loading, setLoading] = useState(true);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [tierFilter, setTierFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [planOptions, setPlanOptions] = useState<PlanOption[]>([]);

  // Status dialog
  const [statusTarget, setStatusTarget] = useState<AdminUserRow | null>(null);
  const [nextStatus, setNextStatus] = useState<'active' | 'suspended' | 'banned'>('banned');
  const [banReason, setBanReason] = useState('');
  const [bannedUntil, setBannedUntil] = useState('');
  const [revokeSessions, setRevokeSessions] = useState(true);
  const [submittingStatus, setSubmittingStatus] = useState(false);

  // Roles dialog
  const [roleTarget, setRoleTarget] = useState<AdminUserRow | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [submittingRoles, setSubmittingRoles] = useState(false);

  // Membership dialog
  const [memberTarget, setMemberTarget] = useState<AdminUserRow | null>(null);
  const [memberMode, setMemberMode] = useState<'grant' | 'extend' | 'revoke'>('grant');
  const [memberPlanCode, setMemberPlanCode] = useState('basic-monthly');
  const [memberChannel, setMemberChannel] = useState('comp');
  const [memberAmountYuan, setMemberAmountYuan] = useState('0');
  const [memberCurrency, setMemberCurrency] = useState('CNY');
  const [memberDurationDays, setMemberDurationDays] = useState('');
  const [memberExternalRef, setMemberExternalRef] = useState('');
  const [memberNotes, setMemberNotes] = useState('');
  const [submittingMember, setSubmittingMember] = useState(false);

  // History dialog
  const [historyTarget, setHistoryTarget] = useState<AdminUserRow | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyData, setHistoryData] = useState<UserHistoryData | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await invokeAdminUsers<{
        users: AdminUserRow[];
        total: number;
        summary: typeof summary;
      }>({
        action: 'list',
        search,
        status: statusFilter,
        tier: tierFilter,
        role: roleFilter,
        page,
        pageSize,
      });
      setUsers(res.users ?? []);
      setTotal(res.total ?? 0);
      if (res.summary) setSummary(res.summary);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载用户列表失败');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, tierFilter, roleFilter, page, pageSize]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    if (!canGrantMembership) return;
    void supabase
      .from('membership_plans')
      .select('code, name, tier, billing_interval, price_cents, currency')
      .order('sort_order', { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) {
          setPlanOptions(data as PlanOption[]);
        }
      });
  }, [canGrantMembership]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const openStatusDialog = (u: AdminUserRow) => {
    setStatusTarget(u);
    setNextStatus(u.account_status === 'active' ? 'banned' : 'active');
    setBanReason(u.ban_reason || '');
    setBannedUntil(u.banned_until ? new Date(u.banned_until).toISOString().slice(0, 16) : '');
    setRevokeSessions(true);
  };

  const handleSubmitStatus = async () => {
    if (!statusTarget) return;
    setSubmittingStatus(true);
    try {
      await invokeAdminUsers({
        action: 'set_status',
        targetUserId: statusTarget.id,
        accountStatus: nextStatus,
        banReason: nextStatus === 'active' ? null : banReason,
        bannedUntil:
          nextStatus !== 'active' && bannedUntil
            ? new Date(bannedUntil).toISOString()
            : null,
        revokeSessions,
      });
      toast.success(`已更新 ${statusTarget.username} 的账号状态为：${ACCOUNT_STATUS_LABELS[nextStatus]}`);
      setStatusTarget(null);
      await fetchUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新账号状态失败');
    } finally {
      setSubmittingStatus(false);
    }
  };

  const openRoleDialog = (u: AdminUserRow) => {
    setRoleTarget(u);
    setSelectedRoles(u.roles.length > 0 ? [...u.roles] : ['user']);
  };

  const toggleRole = (role: AppRole) => {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  };

  const handleSubmitRoles = async () => {
    if (!roleTarget) return;
    setSubmittingRoles(true);
    try {
      await invokeAdminUsers({
        action: 'set_roles',
        targetUserId: roleTarget.id,
        roles: selectedRoles.length > 0 ? selectedRoles : ['user'],
      });
      toast.success(`已更新 ${roleTarget.username} 的角色配置`);
      setRoleTarget(null);
      await fetchUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新角色失败');
    } finally {
      setSubmittingRoles(false);
    }
  };

  const openMemberDialog = (u: AdminUserRow) => {
    setMemberTarget(u);
    setMemberMode(u.subscription.subscribed ? 'extend' : 'grant');
    const defaultPlan = u.subscription.plan_code || planOptions[0]?.code || 'basic-monthly';
    setMemberPlanCode(defaultPlan);
    setMemberChannel('comp');
    setMemberAmountYuan('0');
    setMemberCurrency('CNY');
    setMemberDurationDays('');
    setMemberExternalRef('');
    setMemberNotes('');
  };

  const handleSubmitMembership = async () => {
    if (!memberTarget) return;
    setSubmittingMember(true);
    try {
      const amountCents = Math.max(0, Math.round((Number(memberAmountYuan) || 0) * 100));
      await invokeAdminUsers({
        action: 'grant_membership',
        targetUserId: memberTarget.id,
        mode: memberMode,
        planCode: memberPlanCode,
        channel: memberChannel,
        amountCents,
        currency: memberCurrency,
        durationDays: memberDurationDays ? Number(memberDurationDays) : null,
        externalRef: memberExternalRef.trim() || null,
        notes: memberNotes.trim() || null,
      });
      toast.success(
        memberMode === 'revoke'
          ? `已取消 ${memberTarget.username} 的会员权益`
          : `已为 ${memberTarget.username} 完成会员${memberMode === 'extend' ? '延期' : '开通'}并写入账单`,
      );
      setMemberTarget(null);
      await fetchUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '变更会员失败');
    } finally {
      setSubmittingMember(false);
    }
  };

  const openHistoryDialog = async (u: AdminUserRow) => {
    setHistoryTarget(u);
    setHistoryLoading(true);
    setHistoryData(null);
    try {
      const res = await invokeAdminUsers<UserHistoryData>({
        action: 'user_history',
        targetUserId: u.id,
      });
      setHistoryData(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载用户记录失败');
    } finally {
      setHistoryLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">注册用户总数</div>
            <div className="text-2xl font-bold mt-1">{summary.totalUsers}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">活跃付费会员</div>
            <div className="text-2xl font-bold text-emerald-600 mt-1">{summary.activeMembers}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">受限 / 封禁账号</div>
            <div className="text-2xl font-bold text-destructive mt-1">{summary.bannedUsers}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">后台授权人员</div>
            <div className="text-2xl font-bold text-primary mt-1">{summary.staffCount}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <Users className="w-5 h-5" />
              用户账号与权限治理
            </CardTitle>
            <Button variant="outline" size="sm" onClick={() => void fetchUsers()} disabled={loading}>
              <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </Button>
          </div>

          <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 md:grid-cols-5 gap-3 mt-4">
            <div className="md:col-span-2 relative flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="搜索用户名、邮箱或用户 ID..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Button type="submit" size="sm" variant="secondary">
                搜索
              </Button>
            </div>

            <Select
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="账号状态" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部账号状态</SelectItem>
                <SelectItem value="active">正常</SelectItem>
                <SelectItem value="suspended">已停用</SelectItem>
                <SelectItem value="banned">已封禁</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={tierFilter}
              onValueChange={(v) => {
                setTierFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="会员档位" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部会员档位</SelectItem>
                <SelectItem value="paid">仅有效付费会员</SelectItem>
                <SelectItem value="free">免费用户</SelectItem>
                <SelectItem value="basic">基础会员</SelectItem>
                <SelectItem value="vip">VIP 会员</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={roleFilter}
              onValueChange={(v) => {
                setRoleFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="角色筛选" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部角色</SelectItem>
                {ALL_APP_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {APP_ROLE_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </form>
        </CardHeader>

        <CardContent>
          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>用户与邮箱验证</TableHead>
                  <TableHead>战绩 / 段位</TableHead>
                  <TableHead>会员与到期日</TableHead>
                  <TableHead>账号状态</TableHead>
                  <TableHead>角色权限</TableHead>
                  <TableHead>最近登录</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                      正在加载用户数据...
                    </TableCell>
                  </TableRow>
                ) : users.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                      未找到符合条件的用户
                    </TableCell>
                  </TableRow>
                ) : (
                  users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Avatar className="w-8 h-8">
                            <AvatarImage src={u.avatar_url || undefined} />
                            <AvatarFallback>{u.username.charAt(0).toUpperCase()}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <div className="font-medium truncate max-w-[160px]">{u.username}</div>
                            <div className="text-xs text-muted-foreground flex items-center gap-1">
                              <span className="truncate max-w-[180px]">{u.email}</span>
                              {u.email_confirmed_at ? (
                                <span title={`已验证: ${formatDateTime(u.email_confirmed_at)}`}>
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                                </span>
                              ) : (
                                <span title="邮箱未验证">
                                  <XCircle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="flex items-center gap-1.5 text-sm">
                          <Trophy className="w-3.5 h-3.5 text-amber-500" />
                          <span className="font-medium">{u.rating}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {u.rank}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {u.games_played} 局 / {u.games_won} 胜
                        </div>
                      </TableCell>

                      <TableCell>
                        {u.subscription.subscribed ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <Badge variant="default" className="text-xs">
                                {u.subscription_tier === 'vip' ? 'VIP 会员' : '基础会员'}
                              </Badge>
                              {u.subscription.source && (
                                <span className="text-[11px] text-muted-foreground">
                                  {SUBSCRIPTION_SOURCE_LABELS[u.subscription.source] ?? u.subscription.source}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              至 {u.subscription.subscription_end ? formatDateTime(u.subscription.subscription_end) : '永久'}
                            </div>
                          </div>
                        ) : (
                          <Badge variant="secondary" className="text-xs">
                            免费用户
                          </Badge>
                        )}
                      </TableCell>

                      <TableCell>
                        <Badge
                          variant={
                            u.account_status === 'active'
                              ? 'outline'
                              : u.account_status === 'suspended'
                                ? 'secondary'
                                : 'destructive'
                          }
                        >
                          {ACCOUNT_STATUS_LABELS[u.account_status] ?? u.account_status}
                        </Badge>
                        {u.account_status !== 'active' && u.ban_reason && (
                          <div
                            className="text-[11px] text-muted-foreground max-w-[140px] truncate mt-0.5"
                            title={u.ban_reason}
                          >
                            {u.ban_reason}
                          </div>
                        )}
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-wrap gap-1 max-w-[180px]">
                          {u.roles.map((r) => (
                            <Badge
                              key={r}
                              variant={r === 'admin' ? 'destructive' : r === 'user' ? 'outline' : 'secondary'}
                              className="text-[11px]"
                            >
                              {APP_ROLE_LABELS[r as AppRole] ?? r}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>

                      <TableCell className="text-xs text-muted-foreground">
                        <div>{formatDateTime(u.last_sign_in_at || u.last_seen_at)}</div>
                        <div className="text-[11px] opacity-75">
                          注册: {new Date(u.created_at).toLocaleDateString('zh-CN')}
                        </div>
                      </TableCell>

                      <TableCell className="text-right">
                        <div className="flex justify-end flex-wrap gap-1">
                          {canManageUsers && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openStatusDialog(u)}
                              title="封禁 / 停用 / 解封"
                            >
                              <Ban className="w-3.5 h-3.5 mr-1" />
                              {u.account_status === 'active' ? '风控' : '解封'}
                            </Button>
                          )}
                          {canManageRoles && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openRoleDialog(u)}
                              title="分配后台角色"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                              角色
                            </Button>
                          )}
                          {canGrantMembership && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openMemberDialog(u)}
                              title="手工开通 / 延期 / 取消会员"
                            >
                              <Crown className="w-3.5 h-3.5 mr-1" />
                              会员
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void openHistoryDialog(u)}
                            title="查看订单与审计记录"
                          >
                            <History className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mt-4 text-sm text-muted-foreground">
            <div>
              共 {total} 名用户 · 第 {page} / {totalPages} 页
            </div>
            <div className="flex items-center gap-2">
              <Select
                value={String(pageSize)}
                onValueChange={(v) => {
                  setPageSize(Number(v));
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-24 h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="20">20 / 页</SelectItem>
                  <SelectItem value="50">50 / 页</SelectItem>
                  <SelectItem value="100">100 / 页</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Account status / ban dialog */}
      <Dialog open={!!statusTarget} onOpenChange={(open) => !open && setStatusTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>账号风控管理 · {statusTarget?.username}</DialogTitle>
            <DialogDescription>
              封禁或停用将立即阻止该用户登录、匹配、保存回放与发起结账，操作会写入审计日志。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>目标状态</Label>
              <Select
                value={nextStatus}
                onValueChange={(v) => setNextStatus(v as 'active' | 'suspended' | 'banned')}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">正常（解封恢复）</SelectItem>
                  <SelectItem value="suspended">临时停用</SelectItem>
                  <SelectItem value="banned">封禁账号</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {nextStatus !== 'active' && (
              <>
                <div className="space-y-1.5">
                  <Label>解封时间（留空表示永久）</Label>
                  <Input
                    type="datetime-local"
                    value={bannedUntil}
                    onChange={(e) => setBannedUntil(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>处理原因</Label>
                  <Textarea
                    rows={3}
                    placeholder="请填写向用户展示及留档的风控原因..."
                    value={banReason}
                    onChange={(e) => setBanReason(e.target.value)}
                  />
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="revoke-sessions"
                    checked={revokeSessions}
                    onCheckedChange={(checked) => setRevokeSessions(Boolean(checked))}
                  />
                  <Label htmlFor="revoke-sessions" className="text-sm font-normal">
                    同时吊销该用户的活动会话记录
                  </Label>
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusTarget(null)}>
              取消
            </Button>
            <Button
              variant={nextStatus === 'active' ? 'default' : 'destructive'}
              onClick={() => void handleSubmitStatus()}
              disabled={submittingStatus}
            >
              {submittingStatus ? '提交中...' : '确认执行'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Role assignment dialog */}
      <Dialog open={!!roleTarget} onOpenChange={(open) => !open && setRoleTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>后台角色分配 · {roleTarget?.username}</DialogTitle>
            <DialogDescription>
              仅超级管理员可调整角色；系统强制保留至少一名超级管理员（admin）。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {ALL_APP_ROLES.map((role) => (
              <div
                key={role}
                className="flex items-start space-x-3 p-2.5 rounded-md border hover:bg-muted/40"
              >
                <Checkbox
                  id={`role-${role}`}
                  checked={selectedRoles.includes(role)}
                  onCheckedChange={() => toggleRole(role)}
                />
                <div className="space-y-0.5 leading-none">
                  <Label htmlFor={`role-${role}`} className="text-sm font-medium cursor-pointer">
                    {APP_ROLE_LABELS[role]} <span className="text-xs text-muted-foreground">({role})</span>
                  </Label>
                  <p className="text-xs text-muted-foreground">{APP_ROLE_DESCRIPTIONS[role]}</p>
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRoleTarget(null)}>
              取消
            </Button>
            <Button onClick={() => void handleSubmitRoles()} disabled={submittingRoles}>
              {submittingRoles ? '保存中...' : '保存角色'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Grant / extend / revoke membership dialog */}
      <Dialog open={!!memberTarget} onOpenChange={(open) => !open && setMemberTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>会员手工管理 · {memberTarget?.username}</DialogTitle>
            <DialogDescription>
              开通或延期将自动写入 `billing_orders` 财务台账并实时同步会员权益与好友上限。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>操作类型</Label>
              <Select
                value={memberMode}
                onValueChange={(v) => setMemberMode(v as 'grant' | 'extend' | 'revoke')}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="grant">新开通 / 重置起算</SelectItem>
                  <SelectItem value="extend">在当前到期日基础上顺延</SelectItem>
                  <SelectItem value="revoke">立即撤销会员权益</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {memberMode !== 'revoke' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>目标套餐</Label>
                    <Select value={memberPlanCode} onValueChange={setMemberPlanCode}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(planOptions.length > 0
                          ? planOptions
                          : [
                              { code: 'basic-monthly', name: '基础会员 · 月卡' },
                              { code: 'basic-yearly', name: '基础会员 · 年卡' },
                            ]
                        ).map((p) => (
                          <SelectItem key={p.code} value={p.code}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>收款 / 核销渠道</Label>
                    <Select value={memberChannel} onValueChange={setMemberChannel}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="comp">官方赠予</SelectItem>
                        <SelectItem value="manual_wechat">微信转账</SelectItem>
                        <SelectItem value="manual_alipay">支付宝转账</SelectItem>
                        <SelectItem value="manual_bank">对公转账</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label>实付金额（元）</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={memberAmountYuan}
                      onChange={(e) => setMemberAmountYuan(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>币种</Label>
                    <Select value={memberCurrency} onValueChange={setMemberCurrency}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="CNY">CNY</SelectItem>
                        <SelectItem value="USD">USD</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>自定义天数</Label>
                    <Input
                      type="number"
                      min="1"
                      max="3650"
                      placeholder="按套餐默认"
                      value={memberDurationDays}
                      onChange={(e) => setMemberDurationDays(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>外部交易流水号（选填，防重复录单）</Label>
                  <Input
                    placeholder="如微信/支付宝/银行回单号"
                    value={memberExternalRef}
                    onChange={(e) => setMemberExternalRef(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <Label>运营备注</Label>
              <Textarea
                rows={2}
                placeholder="填写核销说明、活动名称或撤回原因..."
                value={memberNotes}
                onChange={(e) => setMemberNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMemberTarget(null)}>
              取消
            </Button>
            <Button
              variant={memberMode === 'revoke' ? 'destructive' : 'default'}
              onClick={() => void handleSubmitMembership()}
              disabled={submittingMember}
            >
              {submittingMember ? '处理中...' : '确认提交'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* User billing & audit history dialog */}
      <Dialog open={!!historyTarget} onOpenChange={(open) => !open && setHistoryTarget(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>用户账单与审计记录 · {historyTarget?.username}</DialogTitle>
            <DialogDescription>{historyTarget?.email}</DialogDescription>
          </DialogHeader>
          {historyLoading ? (
            <div className="py-8 text-center text-muted-foreground">正在加载历史记录...</div>
          ) : (
            <div className="space-y-6">
              <div>
                <h4 className="font-semibold text-sm mb-2">账单订单记录</h4>
                {!historyData?.canViewBilling ? (
                  <p className="text-xs text-muted-foreground">当前角色无 `billing.read` 权限，已隐藏订单明细。</p>
                ) : historyData.orders.length === 0 ? (
                  <p className="text-xs text-muted-foreground">暂无订单记录</p>
                ) : (
                  <div className="space-y-2">
                    {historyData.orders.map((o) => (
                      <div key={o.id} className="p-2.5 border rounded-md text-xs flex justify-between gap-3">
                        <div>
                          <div className="font-medium">
                            {o.order_no} · {o.plan_code || '-'}
                          </div>
                          <div className="text-muted-foreground mt-0.5">
                            {BILLING_CHANNEL_LABELS[o.channel] ?? o.channel} · {formatDateTime(o.created_at)}
                            {o.notes ? ` · ${o.notes}` : ''}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-semibold">
                            {formatCurrencyCents(o.amount_cents, o.currency)}
                          </div>
                          <Badge variant="outline" className="text-[10px] mt-0.5">
                            {ORDER_STATUS_LABELS[o.status] ?? o.status}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="font-semibold text-sm mb-2">后台审计日志</h4>
                {!historyData?.canViewAudit ? (
                  <p className="text-xs text-muted-foreground">当前角色无 `audit.read` 权限，已隐藏审计日志。</p>
                ) : historyData.auditLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">暂无针对该用户的后台操作记录</p>
                ) : (
                  <div className="space-y-2">
                    {historyData.auditLogs.map((log) => (
                      <div key={log.id} className="p-2.5 border rounded-md text-xs">
                        <div className="flex justify-between">
                          <span className="font-medium">{log.action_type}</span>
                          <span className="text-muted-foreground">{formatDateTime(log.created_at)}</span>
                        </div>
                        {log.details && (
                          <pre className="mt-1 text-[11px] text-muted-foreground overflow-x-auto whitespace-pre-wrap">
                            {JSON.stringify(log.details)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default UserManagementTable;
