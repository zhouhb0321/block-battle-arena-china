import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { Search, DollarSign, Users, TrendingUp, Calendar, RefreshCw } from 'lucide-react';

interface SubscriberRow {
  id: string;
  user_id: string | null;
  username: string;
  email: string;
  subscription_tier: string;
  subscribed: boolean;
  subscription_end: string | null;
  created_at: string;
  updated_at: string;
  stripe_customer_id?: string | null;
}

interface RevenueMonth {
  month: string;
  activeSubscribers: number;
  newSubscribers: number;
}

const RevenueManagement: React.FC = () => {
  const [subscribers, setSubscribers] = useState<SubscriberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterTier, setFilterTier] = useState('all');
  const { toast } = useToast();
  const [revenueMonths, setRevenueMonths] = useState<RevenueMonth[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      // Authoritative subscription rows come from the Stripe webhook; read them
      // through the admin-guarded SECURITY DEFINER function.
      const { data, error } = await supabase.rpc('get_subscribers_safe');
      if (error) throw error;

      const ids = (data || []).map((sub: any) => sub.user_id).filter(Boolean);
      let profileMap = new Map<string, string>();
      if (ids.length > 0) {
        const { data: profiles } = await supabase
          .from('user_profiles')
          .select('id, username')
          .in('id', ids);
        profileMap = new Map((profiles || []).map((p: any) => [p.id, p.username]));
      }

      const rows = (data || []).map((sub: any) => ({
        id: sub.id,
        user_id: sub.user_id,
        username: profileMap.get(sub.user_id) || (sub.masked_email ? sub.masked_email.split('@')[0] : 'Unknown'),
        email: sub.masked_email || '',
        subscription_tier: sub.subscription_tier || 'free',
        subscribed: Boolean(sub.subscribed),
        subscription_end: sub.subscription_end,
        created_at: sub.created_at,
        updated_at: sub.updated_at,
        stripe_customer_id: sub.stripe_status === 'has_stripe_id' ? 'linked' : null,
      }));
      setSubscribers(rows);

      // Monthly breakdown is derived from the real rows: new subscribers per
      // month plus the snapshot of active subscribers as of that month end.
      const byMonth = new Map<string, { newCount: number }>();
      for (const row of rows) {
        const key = String(row.created_at || '').slice(0, 7);
        if (!key) continue;
        byMonth.set(key, { newCount: (byMonth.get(key)?.newCount || 0) + 1 });
      }
      const months: RevenueMonth[] = [...byMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-12)
        .map(([month, stats]) => ({
          month,
          newSubscribers: stats.newCount,
          activeSubscribers: rows.filter(row => {
            if (!row.subscribed) return false;
            const created = String(row.created_at || '').slice(0, 7);
            return created <= month && (!row.subscription_end || row.subscription_end.slice(0, 7) >= month);
          }).length,
        }));
      setRevenueMonths(months);
    } catch (error) {
      console.error('Error fetching subscribers:', error);
      toast({
        title: '错误',
        description: '获取订阅用户数据失败',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredSubscribers = subscribers.filter(subscriber => {
    const matchesSearch = !searchTerm ||
      subscriber.username.toLowerCase().includes(searchTerm.toLowerCase()) ||
      subscriber.email.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesTier = filterTier === 'all' || subscriber.subscription_tier === filterTier;
    return matchesSearch && matchesTier;
  });

  const activeSubscribers = subscribers.filter(s => s.subscribed).length;
  const expiringSoon = subscribers.filter(s => {
    if (!s.subscribed || !s.subscription_end) return false;
    const end = new Date(s.subscription_end).getTime();
    return end > Date.now() && end < Date.now() + 7 * 24 * 60 * 60 * 1000;
  }).length;
  const latestMonth = revenueMonths[revenueMonths.length - 1];

  const getTierBadge = (tier: string, subscribed: boolean) => {
    if (!subscribed) return <Badge variant="secondary">未订阅</Badge>;
    switch (tier) {
      case 'basic': return <Badge variant="outline">基础版</Badge>;
      case 'premium': return <Badge variant="default">高级版</Badge>;
      case 'vip': return <Badge className="bg-gradient-to-r from-purple-500 to-pink-500">VIP</Badge>;
      default: return <Badge variant="secondary">{tier}</Badge>;
    }
  };

  const formatDateTime = (dateString: string | null) => {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleString('zh-CN');
  };

  if (loading) {
    return <div className="flex justify-center p-8">加载收入管理数据中...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold">收入管理</h2>
        <Button variant="outline" size="sm" onClick={loadAll}>
          <RefreshCw className="h-4 w-4 mr-2" />
          刷新
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center">
              <Users className="h-8 w-8 text-blue-600" />
              <div className="ml-4">
                <div className="text-2xl font-bold">{subscribers.length}</div>
                <p className="text-sm text-muted-foreground">订阅用户总数</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center">
              <TrendingUp className="h-8 w-8 text-green-600" />
              <div className="ml-4">
                <div className="text-2xl font-bold">{activeSubscribers}</div>
                <p className="text-sm text-muted-foreground">活跃订阅用户</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center">
              <DollarSign className="h-8 w-8 text-yellow-600" />
              <div className="ml-4">
                <div className="text-2xl font-bold">Stripe</div>
                <p className="text-sm text-muted-foreground">收入以 Stripe 账单为准</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center">
              <Calendar className="h-8 w-8 text-purple-600" />
              <div className="ml-4">
                <div className="text-2xl font-bold">{expiringSoon}</div>
                <p className="text-sm text-muted-foreground">7 天内到期</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="subscribers" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="subscribers">订阅用户</TabsTrigger>
          <TabsTrigger value="analytics">订阅趋势</TabsTrigger>
        </TabsList>

        <TabsContent value="subscribers" className="space-y-4">
          <Card>
            <CardContent className="pt-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="relative">
                  <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="搜索用户名或邮箱..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10"
                  />
                </div>
                <div>
                  <select
                    value={filterTier}
                    onChange={(e) => setFilterTier(e.target.value)}
                    className="w-full p-2 border rounded-md"
                  >
                    <option value="all">所有订阅层级</option>
                    <option value="free">免费用户</option>
                    <option value="basic">基础版</option>
                    <option value="premium">高级版</option>
                    <option value="vip">VIP版</option>
                  </select>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>订阅用户列表 ({filteredSubscribers.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>用户名</TableHead>
                      <TableHead>邮箱</TableHead>
                      <TableHead>订阅层级</TableHead>
                      <TableHead>订阅状态</TableHead>
                      <TableHead>到期时间</TableHead>
                      <TableHead>创建时间</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredSubscribers.map((subscriber) => (
                      <TableRow key={subscriber.id}>
                        <TableCell className="font-medium">{subscriber.username}</TableCell>
                        <TableCell>{subscriber.email}</TableCell>
                        <TableCell>
                          {getTierBadge(subscriber.subscription_tier, subscriber.subscribed)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={subscriber.subscribed ? 'default' : 'secondary'}>
                            {subscriber.subscribed ? '已订阅' : '未订阅'}
                          </Badge>
                        </TableCell>
                        <TableCell>{formatDateTime(subscriber.subscription_end)}</TableCell>
                        <TableCell>{formatDateTime(subscriber.created_at)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="analytics" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>月度订阅趋势</CardTitle>
            </CardHeader>
            <CardContent>
              {revenueMonths.length === 0 ? (
                <p className="text-muted-foreground">暂无订阅数据</p>
              ) : (
                <div className="space-y-4">
                  {revenueMonths.map((month) => (
                    <div key={month.month} className="flex justify-between items-center p-3 border rounded">
                      <div>
                        <div className="font-medium">{month.month}</div>
                        <div className="text-sm text-muted-foreground">
                          新增 {month.newSubscribers} 人
                        </div>
                      </div>
                      <div className="text-lg font-bold">{month.activeSubscribers} 活跃订阅</div>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground mt-4">
                订阅状态由 Stripe webhook 同步；收入金额请以 Stripe 账单为准。
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default RevenueManagement;
