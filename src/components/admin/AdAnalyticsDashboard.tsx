import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, MousePointerClick, Eye, Percent, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  getAdAnalyticsReport,
  listAdvertisements,
  listAdvertisers,
  type AdAnalyticsResponse,
  type AdAnalyticsScope,
} from '@/utils/adminAdsApi';
import {
  AD_SLOT_META,
  ALLOWED_AD_SLOTS,
  getAdSlotLabel,
  type AdSlotCode,
} from '@/utils/adValidation';

export interface AdAnalyticsCreativeOption {
  id: string;
  title: string;
  slot_code: string;
  advertiser_id?: string | null;
}

export interface AdAnalyticsAdvertiserOption {
  id: string;
  brand_name: string;
  company_name: string;
}

export interface AdAnalyticsDashboardProps {
  /** Initial aggregation scope; defaults to site-wide (`all`). */
  initialScope?: AdAnalyticsScope;
  /** Optional initial ad creative ID when opening directly in `ad` scope. */
  initialAdId?: string;
  /** Optional initial slot code when opening directly in `slot` scope. */
  initialSlotCode?: AdSlotCode;
  /** Optional initial advertiser ID when opening directly in `advertiser` scope. */
  initialAdvertiserId?: string;
  /** Optional preloaded creatives list to populate the creative selector without extra fetches. */
  ads?: AdAnalyticsCreativeOption[];
  /** Optional preloaded advertisers list to populate the advertiser selector without extra fetches. */
  advertisers?: AdAnalyticsAdvertiserOption[];
}

const CHART_COLORS = [
  'hsl(var(--chart-1))',
  'hsl(var(--chart-2))',
  'hsl(var(--chart-3))',
  'hsl(var(--chart-4))',
  'hsl(var(--chart-5))',
];

function formatDateInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function daysAgoInput(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return formatDateInput(d);
}

export const AdAnalyticsDashboard: React.FC<AdAnalyticsDashboardProps> = ({
  initialScope = 'all',
  initialAdId = '',
  initialSlotCode = 'lobby_bottom',
  initialAdvertiserId = '',
  ads: adsProp,
  advertisers: advertisersProp,
}) => {
  const [scope, setScope] = useState<AdAnalyticsScope>(initialScope);
  const [selectedAdId, setSelectedAdId] = useState<string>(initialAdId);
  const [selectedSlotCode, setSelectedSlotCode] = useState<AdSlotCode>(initialSlotCode);
  const [selectedAdvertiserId, setSelectedAdvertiserId] = useState<string>(initialAdvertiserId);
  const [startDate, setStartDate] = useState<string>(() => daysAgoInput(7));
  const [endDate, setEndDate] = useState<string>(() => formatDateInput(new Date()));

  const [creativeOptions, setCreativeOptions] = useState<AdAnalyticsCreativeOption[]>(adsProp ?? []);
  const [advertiserOptions, setAdvertiserOptions] = useState<AdAnalyticsAdvertiserOption[]>(
    advertisersProp ?? [],
  );

  const [analytics, setAnalytics] = useState<AdAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  // Sync external navigation props (e.g., jumping to a specific creative's analytics)
  useEffect(() => {
    setScope(initialScope);
  }, [initialScope]);

  useEffect(() => {
    if (initialAdId) {
      setSelectedAdId(initialAdId);
    }
  }, [initialAdId]);

  useEffect(() => {
    if (initialSlotCode) {
      setSelectedSlotCode(initialSlotCode);
    }
  }, [initialSlotCode]);

  useEffect(() => {
    if (initialAdvertiserId) {
      setSelectedAdvertiserId(initialAdvertiserId);
    }
  }, [initialAdvertiserId]);

  useEffect(() => {
    if (adsProp) setCreativeOptions(adsProp);
  }, [adsProp]);

  useEffect(() => {
    if (advertisersProp) setAdvertiserOptions(advertisersProp);
  }, [advertisersProp]);

  // Load options automatically if mounted standalone without preloaded arrays
  useEffect(() => {
    if (adsProp && advertisersProp) return;
    let active = true;
    const loadOptions = async () => {
      try {
        const [loadedAds, loadedAdvs] = await Promise.all([
          adsProp ? Promise.resolve(adsProp) : listAdvertisements(),
          advertisersProp ? Promise.resolve(advertisersProp) : listAdvertisers(),
        ]);
        if (!active) return;
        setCreativeOptions(loadedAds);
        setAdvertiserOptions(loadedAdvs);
      } catch {
        // Non-blocking: analytics query itself will surface auth errors if any.
      }
    };
    void loadOptions();
    return () => {
      active = false;
    };
  }, [adsProp, advertisersProp]);

  const fetchAnalytics = useCallback(async () => {
    if (scope === 'ad' && !selectedAdId) {
      setAnalytics(null);
      return;
    }
    if (scope === 'advertiser' && !selectedAdvertiserId) {
      setAnalytics(null);
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      toast.error('结束日期不能早于开始日期');
      return;
    }

    setLoading(true);
    try {
      const data = await getAdAnalyticsReport({
        scope,
        advertiser_id: scope === 'advertiser' ? selectedAdvertiserId : undefined,
        slot_code: scope === 'slot' ? selectedSlotCode : undefined,
        ad_id: scope === 'ad' ? selectedAdId : undefined,
        start_date: startDate,
        end_date: endDate,
      });
      setAnalytics(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载广告数据报表失败');
    } finally {
      setLoading(false);
    }
  }, [scope, selectedAdId, selectedAdvertiserId, selectedSlotCode, startDate, endDate]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  const applyQuickRange = (days: number) => {
    setStartDate(daysAgoInput(days));
    setEndDate(formatDateInput(new Date()));
  };

  const handleScopeChange = (nextScope: AdAnalyticsScope) => {
    setScope(nextScope);
    if (nextScope === 'ad' && !selectedAdId && creativeOptions.length > 0) {
      setSelectedAdId(creativeOptions[0].id);
    }
    if (nextScope === 'advertiser' && !selectedAdvertiserId && advertiserOptions.length > 0) {
      setSelectedAdvertiserId(advertiserOptions[0].id);
    }
  };

  const needsEntitySelection =
    (scope === 'ad' && !selectedAdId) || (scope === 'advertiser' && !selectedAdvertiserId);

  return (
    <div className="space-y-6">
      {/* 多维筛选控制栏 */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-lg flex items-center gap-2">
                <BarChart3 className="w-5 h-5" />
                广告投放数据报表
              </CardTitle>
              <CardDescription>
                支持全站、广告主、4 个非核心广告位与单条创意维度按自定义时间区间聚合分析
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" onClick={() => applyQuickRange(7)}>
                近 7 天
              </Button>
              <Button variant="outline" size="sm" onClick={() => applyQuickRange(30)}>
                近 30 天
              </Button>
              <Button variant="outline" size="sm" onClick={() => applyQuickRange(90)}>
                近 90 天
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void fetchAnalytics()}
                disabled={loading}
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <Label>统计维度</Label>
              <Select value={scope} onValueChange={(v) => handleScopeChange(v as AdAnalyticsScope)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全站汇总</SelectItem>
                  <SelectItem value="advertiser">按广告主</SelectItem>
                  <SelectItem value="slot">按广告位</SelectItem>
                  <SelectItem value="ad">按单条创意</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {scope === 'advertiser' && (
              <div className="space-y-1.5">
                <Label>选择广告主</Label>
                <Select value={selectedAdvertiserId} onValueChange={setSelectedAdvertiserId}>
                  <SelectTrigger>
                    <SelectValue placeholder="请选择广告主" />
                  </SelectTrigger>
                  <SelectContent>
                    {advertiserOptions.length === 0 ? (
                      <SelectItem value="__empty" disabled>
                        暂无广告主
                      </SelectItem>
                    ) : (
                      advertiserOptions.map((adv) => (
                        <SelectItem key={adv.id} value={adv.id}>
                          {adv.brand_name}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
            )}

            {scope === 'slot' && (
              <div className="space-y-1.5">
                <Label>选择广告位</Label>
                <Select
                  value={selectedSlotCode}
                  onValueChange={(v) => setSelectedSlotCode(v as AdSlotCode)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALLOWED_AD_SLOTS.map((code) => (
                      <SelectItem key={code} value={code}>
                        {AD_SLOT_META[code].label} ({code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {scope === 'ad' && (
              <div className="space-y-1.5">
                <Label>选择广告创意</Label>
                <Select value={selectedAdId} onValueChange={setSelectedAdId}>
                  <SelectTrigger>
                    <SelectValue placeholder="请选择广告创意" />
                  </SelectTrigger>
                  <SelectContent>
                    {creativeOptions.length === 0 ? (
                      <SelectItem value="__empty" disabled>
                        暂无广告创意
                      </SelectItem>
                    ) : (
                      creativeOptions.map((ad) => (
                        <SelectItem key={ad.id} value={ad.id}>
                          {ad.title} ({getAdSlotLabel(ad.slot_code)})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="analytics-start">开始日期</Label>
              <Input
                id="analytics-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="analytics-end">结束日期</Label>
              <Input
                id="analytics-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {needsEntitySelection ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            请在上方选择具体的{scope === 'advertiser' ? '广告主' : '广告创意'}以查看统计数据
          </CardContent>
        </Card>
      ) : loading && !analytics ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">正在聚合报表数据...</CardContent>
        </Card>
      ) : !analytics ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">暂无统计数据</CardContent>
        </Card>
      ) : (
        <>
          {/* 汇总指标卡 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">区间曝光次数</CardTitle>
                <Eye className="w-4 h-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">
                  {analytics.summary.totalImpressions.toLocaleString()}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  累计总曝光：{analytics.summary.lifetimeImpressions.toLocaleString()}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">区间点击次数</CardTitle>
                <MousePointerClick className="w-4 h-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">
                  {analytics.summary.totalClicks.toLocaleString()}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  累计总点击：{analytics.summary.lifetimeClicks.toLocaleString()}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">区间点击率 (CTR)</CardTitle>
                <Percent className="w-4 h-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">{analytics.summary.ctr.toFixed(2)}%</div>
                <p className="text-xs text-muted-foreground mt-1">
                  统计范围：{startDate} ~ {endDate}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">覆盖广告创意</CardTitle>
                <BarChart3 className="w-4 h-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">
                  {analytics.summary.activeAdsCount} / {analytics.summary.totalAdsCount}
                </div>
                <p className="text-xs text-muted-foreground mt-1">投放中 / 范围内全部创意</p>
              </CardContent>
            </Card>
          </div>

          {/* 曝光与点击趋势图 */}
          <Card>
            <CardHeader>
              <CardTitle>每日曝光与点击趋势</CardTitle>
            </CardHeader>
            <CardContent>
              {analytics.timeSeries.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground">
                  选定时间区间内暂无曝光或点击记录
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={analytics.timeSeries}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Line
                      type="monotone"
                      dataKey="impressions"
                      stroke={CHART_COLORS[0]}
                      strokeWidth={2}
                      name="曝光"
                    />
                    <Line
                      type="monotone"
                      dataKey="clicks"
                      stroke={CHART_COLORS[1]}
                      strokeWidth={2}
                      name="点击"
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          {/* 设备与地区分布 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>设备类型分布</CardTitle>
              </CardHeader>
              <CardContent>
                {analytics.deviceBreakdown.length === 0 ? (
                  <div className="py-12 text-center text-muted-foreground">暂无设备分布数据</div>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <PieChart>
                      <Pie
                        data={analytics.deviceBreakdown}
                        cx="50%"
                        cy="50%"
                        outerRadius={85}
                        dataKey="impressions"
                        nameKey="name"
                        label={({ name, percent }) => `${name} ${Math.round(percent * 100)}%`}
                      >
                        {analytics.deviceBreakdown.map((item, idx) => (
                          <Cell
                            key={item.name}
                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>地区曝光分布 (Top 10)</CardTitle>
              </CardHeader>
              <CardContent>
                {analytics.regionBreakdown.length === 0 ? (
                  <div className="py-12 text-center text-muted-foreground">暂无地区分布数据</div>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={analytics.regionBreakdown}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="impressions" fill={CHART_COLORS[2]} name="曝光" />
                      <Bar dataKey="clicks" fill={CHART_COLORS[3]} name="点击" />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 广告位对比 & 创意表现排行 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>4 个非核心广告位表现</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>广告位</TableHead>
                      <TableHead className="text-right">曝光</TableHead>
                      <TableHead className="text-right">点击</TableHead>
                      <TableHead className="text-right">CTR</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.slotBreakdown.map((slot) => (
                      <TableRow key={slot.slot_code}>
                        <TableCell>
                          <div className="font-medium">{getAdSlotLabel(slot.slot_code)}</div>
                          <div className="text-xs text-muted-foreground">{slot.slot_code}</div>
                        </TableCell>
                        <TableCell className="text-right">{slot.impressions.toLocaleString()}</TableCell>
                        <TableCell className="text-right">{slot.clicks.toLocaleString()}</TableCell>
                        <TableCell className="text-right">{slot.ctr.toFixed(2)}%</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>创意效果明细 (Top 20)</CardTitle>
              </CardHeader>
              <CardContent>
                {analytics.adBreakdown.length === 0 ? (
                  <div className="py-8 text-center text-muted-foreground">当前维度下暂无创意</div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>创意标题</TableHead>
                          <TableHead>广告位</TableHead>
                          <TableHead className="text-right">曝光</TableHead>
                          <TableHead className="text-right">点击</TableHead>
                          <TableHead className="text-right">CTR</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {analytics.adBreakdown.map((item) => (
                          <TableRow key={item.ad_id}>
                            <TableCell>
                              <div className="font-medium max-w-[160px] truncate" title={item.title}>
                                {item.title}
                              </div>
                              {item.advertiser_name && (
                                <div className="text-xs text-muted-foreground">
                                  {item.advertiser_name}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{getAdSlotLabel(item.slot_code)}</Badge>
                            </TableCell>
                            <TableCell className="text-right">{item.impressions.toLocaleString()}</TableCell>
                            <TableCell className="text-right">{item.clicks.toLocaleString()}</TableCell>
                            <TableCell className="text-right">{item.ctr.toFixed(2)}%</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
};

export default AdAnalyticsDashboard;
