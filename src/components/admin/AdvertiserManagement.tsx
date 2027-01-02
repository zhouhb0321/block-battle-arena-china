import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  FileText,
  PauseCircle,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  createAdvertiser,
  generateSettlement,
  getAdminAdsPermissions,
  listAdvertisers,
  listSettlements,
  pauseAdvertiserAds,
  reviewAdvertiser,
  updateAdvertiser,
  updateSettlement,
  type AdminAdsPermissions,
  type Advertiser,
  type AdvertiserReviewStatus,
  type AdvertiserSettlement,
  type AdvertiserStatus,
  type SettlementBillingModel,
  type SettlementStatus,
} from '@/utils/adminAdsApi';
import { formatCurrencyCents, validateDateRange, validateHttpsUrl } from '@/utils/adValidation';

export interface AdvertiserManagementProps {
  /** Force read-only view even when the current user has write permissions. */
  readOnly?: boolean;
  /** Optional pre-resolved `ads.manage` permission from a parent container. */
  canManage?: boolean;
  /** Optional pre-resolved `ads.settlements` (or `ads.manage`) permission from a parent container. */
  canManageSettlements?: boolean;
  /** Optional callback triggered after advertisers or settlements mutate. */
  onDataChanged?: () => void;
}

const REVIEW_STATUS_META: Record<
  AdvertiserReviewStatus,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  pending: { label: '待审核', variant: 'secondary' },
  approved: { label: '已通过', variant: 'default' },
  rejected: { label: '已驳回', variant: 'destructive' },
  suspended: { label: '已停用', variant: 'destructive' },
};

const ADVERTISER_STATUS_META: Record<
  AdvertiserStatus,
  { label: string; variant: 'default' | 'secondary' | 'outline' }
> = {
  active: { label: '合作中', variant: 'default' },
  paused: { label: '已暂停', variant: 'secondary' },
  archived: { label: '已归档', variant: 'outline' },
};

const SETTLEMENT_STATUS_META: Record<
  SettlementStatus,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  draft: { label: '草稿', variant: 'secondary' },
  invoiced: { label: '已开票', variant: 'outline' },
  paid: { label: '已打款', variant: 'default' },
  void: { label: '已作废', variant: 'destructive' },
};

const BILLING_MODEL_LABELS: Record<SettlementBillingModel, string> = {
  fixed: '固定包时段',
  cpm: 'CPM (千次曝光)',
  cpc: 'CPC (按次点击)',
};

interface AdvertiserFormState {
  company_name: string;
  brand_name: string;
  industry: string;
  website_url: string;
  logo_url: string;
  license_no: string;
  license_doc_url: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  contract_start: string;
  contract_end: string;
  total_budget_yuan: string;
  spent_yuan: string;
  currency: string;
  status: AdvertiserStatus;
  notes: string;
}

const EMPTY_ADVERTISER_FORM: AdvertiserFormState = {
  company_name: '',
  brand_name: '',
  industry: '',
  website_url: '',
  logo_url: '',
  license_no: '',
  license_doc_url: '',
  contact_name: '',
  contact_email: '',
  contact_phone: '',
  contract_start: '',
  contract_end: '',
  total_budget_yuan: '0',
  spent_yuan: '0',
  currency: 'CNY',
  status: 'active',
  notes: '',
};

function getCurrentMonthRange(): { period: string; start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return {
    period: `${y}-${m}`,
    start: `${y}-${m}-01`,
    end: `${y}-${m}-${String(lastDay).padStart(2, '0')}`,
  };
}

export const AdvertiserManagement: React.FC<AdvertiserManagementProps> = ({
  readOnly = false,
  canManage: canManageProp,
  canManageSettlements: canManageSettlementsProp,
  onDataChanged,
}) => {
  const [permissions, setPermissions] = useState<AdminAdsPermissions | null>(null);
  const [permError, setPermError] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'advertisers' | 'settlements'>('advertisers');

  // Advertisers state
  const [advertisers, setAdvertisers] = useState<Advertiser[]>([]);
  const [loadingAdvertisers, setLoadingAdvertisers] = useState(true);
  const [advSearch, setAdvSearch] = useState('');
  const [advReviewFilter, setAdvReviewFilter] = useState<string>('all');
  const [advStatusFilter, setAdvStatusFilter] = useState<string>('all');

  // Advertiser CRUD dialog
  const [advDialogOpen, setAdvDialogOpen] = useState(false);
  const [editingAdvertiser, setEditingAdvertiser] = useState<Advertiser | null>(null);
  const [advForm, setAdvForm] = useState<AdvertiserFormState>(EMPTY_ADVERTISER_FORM);
  const [savingAdv, setSavingAdv] = useState(false);

  // Advertiser review dialog
  const [reviewTarget, setReviewTarget] = useState<Advertiser | null>(null);
  const [reviewStatus, setReviewStatus] = useState<AdvertiserReviewStatus>('approved');
  const [reviewNotes, setReviewNotes] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  // Pause all ads confirm
  const [pauseTarget, setPauseTarget] = useState<Advertiser | null>(null);
  const [pausingAds, setPausingAds] = useState(false);

  // Settlements state
  const [settlements, setSettlements] = useState<AdvertiserSettlement[]>([]);
  const [loadingSettlements, setLoadingSettlements] = useState(true);
  const [settleAdvertiserFilter, setSettleAdvertiserFilter] = useState<string>('all');
  const [settleStatusFilter, setSettleStatusFilter] = useState<string>('all');
  const [settleSearch, setSettleSearch] = useState('');

  // Generate settlement dialog
  const defaultRange = useMemo(() => getCurrentMonthRange(), []);
  const [genDialogOpen, setGenDialogOpen] = useState(false);
  const [genForm, setGenForm] = useState({
    advertiser_id: '',
    billing_period: defaultRange.period,
    start_date: defaultRange.start,
    end_date: defaultRange.end,
    billing_model: 'cpm' as SettlementBillingModel,
    unit_price_yuan: '20',
    fixed_amount_yuan: '0',
    currency: 'CNY',
    notes: '',
  });
  const [generatingSettlement, setGeneratingSettlement] = useState(false);

  // Update settlement dialog
  const [editingSettlement, setEditingSettlement] = useState<AdvertiserSettlement | null>(null);
  const [settleUpdateForm, setSettleUpdateForm] = useState({
    status: 'draft' as SettlementStatus,
    invoice_no: '',
    paid_at: '',
    amount_yuan: '0',
    notes: '',
  });
  const [updatingSettlement, setUpdatingSettlement] = useState(false);

  const effectiveCanManage = !readOnly && (canManageProp ?? permissions?.canManage ?? false);
  const effectiveCanManageSettlements =
    !readOnly && (canManageSettlementsProp ?? permissions?.canManageSettlements ?? effectiveCanManage);

  const loadPermissions = useCallback(async () => {
    if (canManageProp !== undefined || canManageSettlementsProp !== undefined) {
      setPermissions({
        roles: [],
        canRead: true,
        canManage: Boolean(canManageProp),
        canManageSettlements: Boolean(canManageSettlementsProp ?? canManageProp),
      });
      return;
    }
    try {
      const perms = await getAdminAdsPermissions();
      setPermissions(perms);
      setPermError(null);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '无权限访问广告商管理';
      setPermError(msg);
      setPermissions({ roles: [], canRead: false, canManage: false, canManageSettlements: false });
    }
  }, [canManageProp, canManageSettlementsProp]);

  const fetchAdvertisers = useCallback(async () => {
    setLoadingAdvertisers(true);
    try {
      const data = await listAdvertisers({
        search: advSearch.trim() || undefined,
        review_status: advReviewFilter !== 'all' ? advReviewFilter : undefined,
        status: advStatusFilter !== 'all' ? advStatusFilter : undefined,
      });
      setAdvertisers(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载广告商列表失败');
    } finally {
      setLoadingAdvertisers(false);
    }
  }, [advSearch, advReviewFilter, advStatusFilter]);

  const fetchSettlements = useCallback(async () => {
    setLoadingSettlements(true);
    try {
      const data = await listSettlements({
        advertiser_id: settleAdvertiserFilter !== 'all' ? settleAdvertiserFilter : undefined,
        status: settleStatusFilter !== 'all' ? settleStatusFilter : undefined,
        search: settleSearch.trim() || undefined,
      });
      setSettlements(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载结算台账失败');
    } finally {
      setLoadingSettlements(false);
    }
  }, [settleAdvertiserFilter, settleStatusFilter, settleSearch]);

  useEffect(() => {
    void loadPermissions();
  }, [loadPermissions]);

  useEffect(() => {
    if (permissions?.canRead) {
      void fetchAdvertisers();
    }
  }, [permissions?.canRead, fetchAdvertisers]);

  useEffect(() => {
    if (permissions?.canRead) {
      void fetchSettlements();
    }
  }, [permissions?.canRead, fetchSettlements]);

  const kpiStats = useMemo(() => {
    const total = advertisers.length;
    const approved = advertisers.filter((a) => a.review_status === 'approved').length;
    const pending = advertisers.filter((a) => a.review_status === 'pending').length;
    const totalBudgetCents = advertisers.reduce((sum, a) => sum + (a.total_budget_cents || 0), 0);
    const totalSpentCents = advertisers.reduce((sum, a) => sum + (a.spent_cents || 0), 0);
    return { total, approved, pending, totalBudgetCents, totalSpentCents };
  }, [advertisers]);

  const openCreateAdvertiser = () => {
    setEditingAdvertiser(null);
    setAdvForm(EMPTY_ADVERTISER_FORM);
    setAdvDialogOpen(true);
  };

  const openEditAdvertiser = (adv: Advertiser) => {
    setEditingAdvertiser(adv);
    setAdvForm({
      company_name: adv.company_name,
      brand_name: adv.brand_name,
      industry: adv.industry ?? '',
      website_url: adv.website_url ?? '',
      logo_url: adv.logo_url ?? '',
      license_no: adv.license_no ?? '',
      license_doc_url: adv.license_doc_url ?? '',
      contact_name: adv.contact_name,
      contact_email: adv.contact_email,
      contact_phone: adv.contact_phone ?? '',
      contract_start: adv.contract_start ?? '',
      contract_end: adv.contract_end ?? '',
      total_budget_yuan: ((adv.total_budget_cents || 0) / 100).toFixed(2),
      spent_yuan: ((adv.spent_cents || 0) / 100).toFixed(2),
      currency: adv.currency || 'CNY',
      status: adv.status,
      notes: adv.notes ?? '',
    });
    setAdvDialogOpen(true);
  };

  const handleSaveAdvertiser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanManage) {
      toast.error('当前账号仅有只读权限');
      return;
    }

    const websiteCheck = validateHttpsUrl(advForm.website_url, { fieldLabel: '官网链接' });
    if (!websiteCheck.valid) {
      toast.error(websiteCheck.error);
      return;
    }
    const logoCheck = validateHttpsUrl(advForm.logo_url, { fieldLabel: 'Logo 链接' });
    if (!logoCheck.valid) {
      toast.error(logoCheck.error);
      return;
    }
    const licenseDocCheck = validateHttpsUrl(advForm.license_doc_url, { fieldLabel: '资质文件链接' });
    if (!licenseDocCheck.valid) {
      toast.error(licenseDocCheck.error);
      return;
    }

    const dateCheck = validateDateRange(advForm.contract_start, advForm.contract_end);
    if (!dateCheck.valid) {
      toast.error(dateCheck.error);
      return;
    }

    const budgetNum = Number(advForm.total_budget_yuan || '0');
    const spentNum = Number(advForm.spent_yuan || '0');
    if (!Number.isFinite(budgetNum) || budgetNum < 0 || !Number.isFinite(spentNum) || spentNum < 0) {
      toast.error('合同预算与已消耗金额必须为非负数字');
      return;
    }

    setSavingAdv(true);
    try {
      const payload = {
        company_name: advForm.company_name.trim(),
        brand_name: advForm.brand_name.trim(),
        industry: advForm.industry.trim() || null,
        website_url: websiteCheck.value,
        logo_url: logoCheck.value,
        license_no: advForm.license_no.trim() || null,
        license_doc_url: licenseDocCheck.value,
        contact_name: advForm.contact_name.trim(),
        contact_email: advForm.contact_email.trim(),
        contact_phone: advForm.contact_phone.trim() || null,
        contract_start: dateCheck.start,
        contract_end: dateCheck.end,
        total_budget_cents: Math.round(budgetNum * 100),
        spent_cents: Math.round(spentNum * 100),
        currency: advForm.currency.trim().toUpperCase() || 'CNY',
        status: advForm.status,
        notes: advForm.notes.trim() || null,
      };

      if (editingAdvertiser) {
        const res = await updateAdvertiser({ id: editingAdvertiser.id, ...payload });
        if (res.paused_ads_count > 0) {
          toast.success(`广告商档案已更新，并自动暂停名下 ${res.paused_ads_count} 条投放中广告`);
        } else {
          toast.success('广告商档案已更新');
        }
      } else {
        await createAdvertiser(payload);
        toast.success('广告商已创建（当前为待审核状态）');
      }

      setAdvDialogOpen(false);
      await fetchAdvertisers();
      onDataChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存广告商失败');
    } finally {
      setSavingAdv(false);
    }
  };

  const openReviewDialog = (adv: Advertiser) => {
    setReviewTarget(adv);
    setReviewStatus(adv.review_status === 'pending' ? 'approved' : adv.review_status);
    setReviewNotes(adv.review_notes ?? '');
  };

  const handleSubmitReview = async () => {
    if (!reviewTarget || !effectiveCanManage) return;
    setSavingReview(true);
    try {
      const res = await reviewAdvertiser({
        id: reviewTarget.id,
        review_status: reviewStatus,
        review_notes: reviewNotes.trim() || null,
      });
      if (res.paused_ads_count > 0) {
        toast.success(`资质审核已更新，并联动暂停名下 ${res.paused_ads_count} 条投放中广告`);
      } else {
        toast.success('资质审核状态已更新');
      }
      setReviewTarget(null);
      await fetchAdvertisers();
      onDataChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新资质审核失败');
    } finally {
      setSavingReview(false);
    }
  };

  const handleConfirmPauseAllAds = async () => {
    if (!pauseTarget || !effectiveCanManage) return;
    setPausingAds(true);
    try {
      const res = await pauseAdvertiserAds(pauseTarget.id);
      toast.success(
        res.paused_ads_count > 0
          ? `已一键暂停「${pauseTarget.brand_name}」名下 ${res.paused_ads_count} 条投放中广告`
          : `「${pauseTarget.brand_name}」当前无投放中的广告`,
      );
      setPauseTarget(null);
      await fetchAdvertisers();
      onDataChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '暂停投放失败');
    } finally {
      setPausingAds(false);
    }
  };

  const handleGenerateSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanManageSettlements) {
      toast.error('当前账号无结算单生成权限');
      return;
    }
    if (!genForm.advertiser_id) {
      toast.error('请选择需要结算的广告商');
      return;
    }

    const dateCheck = validateDateRange(genForm.start_date, genForm.end_date);
    if (!dateCheck.valid || !dateCheck.start || !dateCheck.end) {
      toast.error(dateCheck.error || '请选择有效的统计起止日期');
      return;
    }

    const unitPriceYuan = Number(genForm.unit_price_yuan || '0');
    const fixedYuan = Number(genForm.fixed_amount_yuan || '0');
    if (
      !Number.isFinite(unitPriceYuan) ||
      unitPriceYuan < 0 ||
      !Number.isFinite(fixedYuan) ||
      fixedYuan < 0
    ) {
      toast.error('单价或固定金额必须为非负数字');
      return;
    }

    setGeneratingSettlement(true);
    try {
      const created = await generateSettlement({
        advertiser_id: genForm.advertiser_id,
        billing_period: genForm.billing_period.trim(),
        start_date: dateCheck.start,
        end_date: dateCheck.end,
        billing_model: genForm.billing_model,
        unit_price_cents: Math.round(unitPriceYuan * 100),
        fixed_amount_cents: Math.round(fixedYuan * 100),
        currency: genForm.currency.trim().toUpperCase() || 'CNY',
        notes: genForm.notes.trim() || null,
      });
      toast.success(
        `已生成结算草稿：曝光 ${created.impressions_billed}、点击 ${created.clicks_billed}，金额 ${formatCurrencyCents(created.amount_cents, created.currency)}`,
      );
      setGenDialogOpen(false);
      await fetchSettlements();
      onDataChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '生成结算单失败');
    } finally {
      setGeneratingSettlement(false);
    }
  };

  const openEditSettlement = (item: AdvertiserSettlement) => {
    setEditingSettlement(item);
    setSettleUpdateForm({
      status: item.status,
      invoice_no: item.invoice_no ?? '',
      paid_at: item.paid_at ? item.paid_at.slice(0, 10) : '',
      amount_yuan: ((item.amount_cents || 0) / 100).toFixed(2),
      notes: item.notes ?? '',
    });
  };

  const handleUpdateSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSettlement || !effectiveCanManageSettlements) return;

    const amountYuan = Number(settleUpdateForm.amount_yuan || '0');
    if (!Number.isFinite(amountYuan) || amountYuan < 0) {
      toast.error('结算金额必须为非负数字');
      return;
    }

    setUpdatingSettlement(true);
    try {
      await updateSettlement({
        id: editingSettlement.id,
        status: settleUpdateForm.status,
        invoice_no: settleUpdateForm.invoice_no.trim() || null,
        paid_at: settleUpdateForm.paid_at.trim() || null,
        amount_cents:
          editingSettlement.status === 'draft'
            ? Math.round(amountYuan * 100)
            : editingSettlement.amount_cents,
        notes: settleUpdateForm.notes.trim() || null,
      });
      toast.success('结算单状态已更新');
      setEditingSettlement(null);
      await Promise.all([fetchSettlements(), fetchAdvertisers()]);
      onDataChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新结算单失败');
    } finally {
      setUpdatingSettlement(false);
    }
  };

  if (permissions && !permissions.canRead) {
    return (
      <Card>
        <CardContent className="py-10 text-center space-y-2">
          <ShieldAlert className="w-10 h-10 text-destructive mx-auto" />
          <p className="font-medium">无权访问广告商与结算管理</p>
          <p className="text-sm text-muted-foreground">{permError || '需要 ads.read 权限'}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Building2 className="w-6 h-6" />
            广告商与结算管理
            {(!effectiveCanManage || readOnly) && (
              <Badge variant="outline" className="text-xs font-normal">
                只读视图
              </Badge>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            管理合作广告主资质审核、合同预算消耗、一键暂停投放及按周期曝光/点击结算台账
          </p>
        </div>
      </div>

      {/* KPI 卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">广告商总数</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{kpiStats.total}</div>
            <p className="text-xs text-muted-foreground mt-1">已通过资质：{kpiStats.approved}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">待资质审核</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-600">{kpiStats.pending}</div>
            <p className="text-xs text-muted-foreground mt-1">审核通过后方可参与线上投放</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">合同总预算</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatCurrencyCents(kpiStats.totalBudgetCents)}</div>
            <p className="text-xs text-muted-foreground mt-1">当前筛选范围内广告商汇总</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">累计已消耗 / 结算</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatCurrencyCents(kpiStats.totalSpentCents)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              消耗占比：
              {kpiStats.totalBudgetCents > 0
                ? `${Math.min(100, Math.round((kpiStats.totalSpentCents / kpiStats.totalBudgetCents) * 100))}%`
                : '0%'}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs
        value={activeSubTab}
        onValueChange={(v) => setActiveSubTab(v as 'advertisers' | 'settlements')}
      >
        <TabsList>
          <TabsTrigger value="advertisers" className="gap-1.5">
            <Building2 className="w-4 h-4" />
            广告商档案 ({advertisers.length})
          </TabsTrigger>
          <TabsTrigger value="settlements" className="gap-1.5">
            <Receipt className="w-4 h-4" />
            结算台账 ({settlements.length})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: 广告商档案 */}
        <TabsContent value="advertisers" className="space-y-4">
          <Card>
            <CardHeader className="space-y-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <CardTitle>广告主档案列表</CardTitle>
                  <CardDescription>
                    驳回或停用广告商资质时，系统将自动联动暂停其名下全部投放中广告
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void fetchAdvertisers()}
                    disabled={loadingAdvertisers}
                  >
                    <RefreshCw className={`w-4 h-4 mr-1.5 ${loadingAdvertisers ? 'animate-spin' : ''}`} />
                    刷新
                  </Button>
                  {effectiveCanManage && (
                    <Button size="sm" onClick={openCreateAdvertiser}>
                      <Plus className="w-4 h-4 mr-1.5" />
                      新建广告商
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="relative md:col-span-2">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    className="pl-9"
                    placeholder="搜索企业名、品牌名、联系人、邮箱或资质号..."
                    value={advSearch}
                    onChange={(e) => setAdvSearch(e.target.value)}
                  />
                </div>
                <Select value={advReviewFilter} onValueChange={setAdvReviewFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="资质审核状态" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部审核状态</SelectItem>
                    <SelectItem value="pending">待审核</SelectItem>
                    <SelectItem value="approved">已通过</SelectItem>
                    <SelectItem value="rejected">已驳回</SelectItem>
                    <SelectItem value="suspended">已停用</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={advStatusFilter} onValueChange={setAdvStatusFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="合作状态" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部合作状态</SelectItem>
                    <SelectItem value="active">合作中</SelectItem>
                    <SelectItem value="paused">已暂停</SelectItem>
                    <SelectItem value="archived">已归档</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>

            <CardContent>
              {loadingAdvertisers ? (
                <div className="py-10 text-center text-muted-foreground">正在加载广告商数据...</div>
              ) : advertisers.length === 0 ? (
                <div className="py-10 text-center text-muted-foreground">暂无符合条件的广告商记录</div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>品牌 / 企业</TableHead>
                        <TableHead>联系人</TableHead>
                        <TableHead>资质审核</TableHead>
                        <TableHead>合作状态与周期</TableHead>
                        <TableHead className="min-w-[180px]">预算与消耗进度</TableHead>
                        <TableHead>名下广告</TableHead>
                        {effectiveCanManage && <TableHead className="text-right">操作</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {advertisers.map((adv) => {
                        const reviewMeta = REVIEW_STATUS_META[adv.review_status] ?? {
                          label: adv.review_status,
                          variant: 'outline' as const,
                        };
                        const statusMeta = ADVERTISER_STATUS_META[adv.status] ?? {
                          label: adv.status,
                          variant: 'outline' as const,
                        };
                        const budgetPct =
                          adv.total_budget_cents > 0
                            ? Math.min(100, Math.round((adv.spent_cents / adv.total_budget_cents) * 100))
                            : 0;

                        return (
                          <TableRow key={adv.id}>
                            <TableCell>
                              <div className="font-medium flex items-center gap-1.5">
                                {adv.brand_name}
                                {adv.website_url && (
                                  <a
                                    href={adv.website_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-muted-foreground hover:text-primary"
                                    title={adv.website_url}
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                )}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {adv.company_name}
                                {adv.industry ? ` · ${adv.industry}` : ''}
                              </div>
                              {adv.license_no && (
                                <div className="text-xs text-muted-foreground">资质号：{adv.license_no}</div>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="text-sm font-medium">{adv.contact_name}</div>
                              <div className="text-xs text-muted-foreground">{adv.contact_email}</div>
                              {adv.contact_phone && (
                                <div className="text-xs text-muted-foreground">{adv.contact_phone}</div>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant={reviewMeta.variant}>{reviewMeta.label}</Badge>
                              {adv.review_notes && (
                                <p className="text-xs text-muted-foreground mt-1 max-w-[180px] truncate" title={adv.review_notes}>
                                  {adv.review_notes}
                                </p>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                              <div className="text-xs text-muted-foreground mt-1">
                                {adv.contract_start || '不限'} ~ {adv.contract_end || '不限'}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-xs">
                                  <span>
                                    {formatCurrencyCents(adv.spent_cents, adv.currency)} /{' '}
                                    {adv.total_budget_cents > 0
                                      ? formatCurrencyCents(adv.total_budget_cents, adv.currency)
                                      : '不限'}
                                  </span>
                                  {adv.total_budget_cents > 0 && (
                                    <span className="text-muted-foreground">{budgetPct}%</span>
                                  )}
                                </div>
                                <Progress value={adv.total_budget_cents > 0 ? budgetPct : 0} className="h-2" />
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="text-sm">
                                投放中 <span className="font-semibold">{adv.active_ads_count ?? 0}</span> /{' '}
                                {adv.total_ads_count ?? 0}
                              </div>
                            </TableCell>
                            {effectiveCanManage && (
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    title="编辑档案"
                                    onClick={() => openEditAdvertiser(adv)}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    title="资质审核"
                                    onClick={() => openReviewDialog(adv)}
                                  >
                                    <ShieldCheck className="w-4 h-4" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    title="一键暂停全部投放广告"
                                    className="text-amber-600 hover:text-amber-700"
                                    disabled={(adv.active_ads_count ?? 0) === 0}
                                    onClick={() => setPauseTarget(adv)}
                                  >
                                    <PauseCircle className="w-4 h-4" />
                                  </Button>
                                </div>
                              </TableCell>
                            )}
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

        {/* Tab 2: 结算台账 */}
        <TabsContent value="settlements" className="space-y-4">
          <Card>
            <CardHeader className="space-y-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <CardTitle>广告商结算台账</CardTitle>
                  <CardDescription>
                    按广告主与统计区间自动聚合真实曝光/点击生成结算单，支持登记发票号与打款状态
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void fetchSettlements()}
                    disabled={loadingSettlements}
                  >
                    <RefreshCw className={`w-4 h-4 mr-1.5 ${loadingSettlements ? 'animate-spin' : ''}`} />
                    刷新
                  </Button>
                  {effectiveCanManageSettlements && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setGenForm((prev) => ({
                          ...prev,
                          advertiser_id: prev.advertiser_id || advertisers[0]?.id || '',
                        }));
                        setGenDialogOpen(true);
                      }}
                      disabled={advertisers.length === 0}
                    >
                      <FileText className="w-4 h-4 mr-1.5" />
                      生成结算单
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    className="pl-9"
                    placeholder="搜索账期、发票号或广告商..."
                    value={settleSearch}
                    onChange={(e) => setSettleSearch(e.target.value)}
                  />
                </div>
                <Select value={settleAdvertiserFilter} onValueChange={setSettleAdvertiserFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="按广告商筛选" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部广告商</SelectItem>
                    {advertisers.map((adv) => (
                      <SelectItem key={adv.id} value={adv.id}>
                        {adv.brand_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={settleStatusFilter} onValueChange={setSettleStatusFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="按结算状态筛选" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部结算状态</SelectItem>
                    <SelectItem value="draft">草稿</SelectItem>
                    <SelectItem value="invoiced">已开票</SelectItem>
                    <SelectItem value="paid">已打款</SelectItem>
                    <SelectItem value="void">已作废</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>

            <CardContent>
              {loadingSettlements ? (
                <div className="py-10 text-center text-muted-foreground">正在加载结算台账...</div>
              ) : settlements.length === 0 ? (
                <div className="py-10 text-center text-muted-foreground">暂无结算单记录</div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>结算周期</TableHead>
                        <TableHead>广告商</TableHead>
                        <TableHead>计费模式</TableHead>
                        <TableHead>计费曝光 / 点击</TableHead>
                        <TableHead>结算金额</TableHead>
                        <TableHead>状态</TableHead>
                        <TableHead>发票号 / 打款时间</TableHead>
                        {effectiveCanManageSettlements && <TableHead className="text-right">操作</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {settlements.map((item) => {
                        const statusMeta = SETTLEMENT_STATUS_META[item.status] ?? {
                          label: item.status,
                          variant: 'outline' as const,
                        };
                        return (
                          <TableRow key={item.id}>
                            <TableCell className="font-medium">{item.billing_period}</TableCell>
                            <TableCell>
                              <div className="font-medium">{item.advertiser_brand || item.advertiser_id.slice(0, 8)}</div>
                              {item.advertiser_company && (
                                <div className="text-xs text-muted-foreground">{item.advertiser_company}</div>
                              )}
                            </TableCell>
                            <TableCell>{BILLING_MODEL_LABELS[item.billing_model] ?? item.billing_model}</TableCell>
                            <TableCell>
                              {item.impressions_billed.toLocaleString()} / {item.clicks_billed.toLocaleString()}
                            </TableCell>
                            <TableCell className="font-semibold">
                              {formatCurrencyCents(item.amount_cents, item.currency)}
                            </TableCell>
                            <TableCell>
                              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                            </TableCell>
                            <TableCell>
                              <div className="text-sm">{item.invoice_no || '-'}</div>
                              {item.paid_at && (
                                <div className="text-xs text-muted-foreground">
                                  打款：{new Date(item.paid_at).toLocaleDateString('zh-CN')}
                                </div>
                              )}
                              {item.notes && (
                                <div className="text-xs text-muted-foreground max-w-[160px] truncate" title={item.notes}>
                                  {item.notes}
                                </div>
                              )}
                            </TableCell>
                            {effectiveCanManageSettlements && (
                              <TableCell className="text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openEditSettlement(item)}
                                >
                                  登记状态
                                </Button>
                              </TableCell>
                            )}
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

      {/* Dialog: 新建 / 编辑广告商 */}
      <Dialog open={advDialogOpen} onOpenChange={setAdvDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingAdvertiser ? '编辑广告商档案' : '新建广告商档案'}</DialogTitle>
            <DialogDescription>
              所有外链字段强制要求 https:// 协议；新建广告商默认进入待审核状态
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveAdvertiser} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="adv-company">企业全称 *</Label>
                <Input
                  id="adv-company"
                  required
                  value={advForm.company_name}
                  onChange={(e) => setAdvForm({ ...advForm, company_name: e.target.value })}
                  placeholder="例如：星辰互动科技有限公司"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-brand">品牌名称 *</Label>
                <Input
                  id="adv-brand"
                  required
                  value={advForm.brand_name}
                  onChange={(e) => setAdvForm({ ...advForm, brand_name: e.target.value })}
                  placeholder="例如：星辰电竞"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="adv-contact-name">联系人 *</Label>
                <Input
                  id="adv-contact-name"
                  required
                  value={advForm.contact_name}
                  onChange={(e) => setAdvForm({ ...advForm, contact_name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-contact-email">联系邮箱 *</Label>
                <Input
                  id="adv-contact-email"
                  type="email"
                  required
                  value={advForm.contact_email}
                  onChange={(e) => setAdvForm({ ...advForm, contact_email: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-contact-phone">联系电话</Label>
                <Input
                  id="adv-contact-phone"
                  value={advForm.contact_phone}
                  onChange={(e) => setAdvForm({ ...advForm, contact_phone: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="adv-industry">所属行业</Label>
                <Input
                  id="adv-industry"
                  value={advForm.industry}
                  onChange={(e) => setAdvForm({ ...advForm, industry: e.target.value })}
                  placeholder="游戏外设 / 电竞赛事 / 数码"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-license">营业执照 / 资质编号</Label>
                <Input
                  id="adv-license"
                  value={advForm.license_no}
                  onChange={(e) => setAdvForm({ ...advForm, license_no: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="adv-website">官网链接 (https://)</Label>
                <Input
                  id="adv-website"
                  type="url"
                  placeholder="https://example.com"
                  value={advForm.website_url}
                  onChange={(e) => setAdvForm({ ...advForm, website_url: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-logo">品牌 Logo (https://)</Label>
                <Input
                  id="adv-logo"
                  type="url"
                  placeholder="https://..."
                  value={advForm.logo_url}
                  onChange={(e) => setAdvForm({ ...advForm, logo_url: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-license-doc">资质文件 (https://)</Label>
                <Input
                  id="adv-license-doc"
                  type="url"
                  placeholder="https://..."
                  value={advForm.license_doc_url}
                  onChange={(e) => setAdvForm({ ...advForm, license_doc_url: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="adv-start">合同开始日期</Label>
                <Input
                  id="adv-start"
                  type="date"
                  value={advForm.contract_start}
                  onChange={(e) => setAdvForm({ ...advForm, contract_start: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-end">合同结束日期</Label>
                <Input
                  id="adv-end"
                  type="date"
                  value={advForm.contract_end}
                  onChange={(e) => setAdvForm({ ...advForm, contract_end: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="adv-budget">合同预算（元）</Label>
                <Input
                  id="adv-budget"
                  type="number"
                  min="0"
                  step="0.01"
                  value={advForm.total_budget_yuan}
                  onChange={(e) => setAdvForm({ ...advForm, total_budget_yuan: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-spent">已消耗（元）</Label>
                <Input
                  id="adv-spent"
                  type="number"
                  min="0"
                  step="0.01"
                  value={advForm.spent_yuan}
                  onChange={(e) => setAdvForm({ ...advForm, spent_yuan: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-currency">币种</Label>
                <Select
                  value={advForm.currency}
                  onValueChange={(value) => setAdvForm({ ...advForm, currency: value })}
                >
                  <SelectTrigger id="adv-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CNY">CNY (人民币)</SelectItem>
                    <SelectItem value="USD">USD (美元)</SelectItem>
                    <SelectItem value="EUR">EUR (欧元)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-status">合作状态</Label>
                <Select
                  value={advForm.status}
                  onValueChange={(value) => setAdvForm({ ...advForm, status: value as AdvertiserStatus })}
                >
                  <SelectTrigger id="adv-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">合作中</SelectItem>
                    <SelectItem value="paused">已暂停</SelectItem>
                    <SelectItem value="archived">已归档</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adv-notes">合作备注</Label>
              <Textarea
                id="adv-notes"
                rows={3}
                value={advForm.notes}
                onChange={(e) => setAdvForm({ ...advForm, notes: e.target.value })}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdvDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={savingAdv}>
                {savingAdv ? '保存中...' : editingAdvertiser ? '保存修改' : '创建广告商'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: 资质审核 */}
      <Dialog open={Boolean(reviewTarget)} onOpenChange={(open) => !open && setReviewTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5" />
              广告商资质审核：{reviewTarget?.brand_name}
            </DialogTitle>
            <DialogDescription>{reviewTarget?.company_name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>审核结论</Label>
              <Select
                value={reviewStatus}
                onValueChange={(v) => setReviewStatus(v as AdvertiserReviewStatus)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pending">待审核 (pending)</SelectItem>
                  <SelectItem value="approved">审核通过 (approved)</SelectItem>
                  <SelectItem value="rejected">审核驳回 (rejected)</SelectItem>
                  <SelectItem value="suspended">暂停/停用 (suspended)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(reviewStatus === 'rejected' || reviewStatus === 'suspended') && (
              <Alert variant="destructive">
                <ShieldAlert className="h-4 w-4" />
                <AlertDescription>
                  提交「{reviewStatus === 'rejected' ? '审核驳回' : '停用'}」后，系统将自动暂停该广告商名下所有正在投放的广告创意。
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="review-notes">审核说明 / 原因</Label>
              <Textarea
                id="review-notes"
                rows={3}
                placeholder="填写资质核验记录、驳回或停用原因..."
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewTarget(null)}>
              取消
            </Button>
            <Button onClick={() => void handleSubmitReview()} disabled={savingReview}>
              {savingReview ? '提交中...' : '确认提交审核'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* AlertDialog: 一键暂停全部广告 */}
      <AlertDialog open={Boolean(pauseTarget)} onOpenChange={(open) => !open && setPauseTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认一键暂停全部投放？</AlertDialogTitle>
            <AlertDialogDescription>
              即将暂停广告商「{pauseTarget?.brand_name}」名下当前全部{' '}
              {pauseTarget?.active_ads_count ?? 0} 条投放中广告。操作会写入审计日志，后续可在广告创意页重新开启。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pausingAds}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmPauseAllAds()} disabled={pausingAds}>
              {pausingAds ? '处理中...' : '确认暂停'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog: 生成结算单 */}
      <Dialog open={genDialogOpen} onOpenChange={setGenDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>生成广告商结算单草稿</DialogTitle>
            <DialogDescription>
              服务端将按所选统计区间实时聚合该广告商的真实曝光与点击量并计算应付金额
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleGenerateSettlement} className="space-y-4">
            <div className="space-y-1.5">
              <Label>广告商 *</Label>
              <Select
                value={genForm.advertiser_id}
                onValueChange={(value) => {
                  const found = advertisers.find((a) => a.id === value);
                  setGenForm({
                    ...genForm,
                    advertiser_id: value,
                    currency: found?.currency || genForm.currency,
                  });
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="请选择广告商" />
                </SelectTrigger>
                <SelectContent>
                  {advertisers.map((adv) => (
                    <SelectItem key={adv.id} value={adv.id}>
                      {adv.brand_name} ({adv.company_name})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="gen-period">结算周期标识 *</Label>
                <Input
                  id="gen-period"
                  required
                  value={genForm.billing_period}
                  onChange={(e) => setGenForm({ ...genForm, billing_period: e.target.value })}
                  placeholder="例如：2027-01"
                />
              </div>
              <div className="space-y-1.5">
                <Label>计费模式 *</Label>
                <Select
                  value={genForm.billing_model}
                  onValueChange={(v) =>
                    setGenForm({ ...genForm, billing_model: v as SettlementBillingModel })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cpm">CPM（按千次曝光）</SelectItem>
                    <SelectItem value="cpc">CPC（按次点击）</SelectItem>
                    <SelectItem value="fixed">固定包时段</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="gen-start">统计开始日期 *</Label>
                <Input
                  id="gen-start"
                  type="date"
                  required
                  value={genForm.start_date}
                  onChange={(e) => setGenForm({ ...genForm, start_date: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gen-end">统计结束日期 *</Label>
                <Input
                  id="gen-end"
                  type="date"
                  required
                  value={genForm.end_date}
                  onChange={(e) => setGenForm({ ...genForm, end_date: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {genForm.billing_model === 'fixed' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="gen-fixed">固定结算金额（元）</Label>
                  <Input
                    id="gen-fixed"
                    type="number"
                    min="0"
                    step="0.01"
                    value={genForm.fixed_amount_yuan}
                    onChange={(e) => setGenForm({ ...genForm, fixed_amount_yuan: e.target.value })}
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="gen-unit">
                    {genForm.billing_model === 'cpm' ? 'CPM 单价（元 / 千次曝光）' : 'CPC 单价（元 / 次点击）'}
                  </Label>
                  <Input
                    id="gen-unit"
                    type="number"
                    min="0"
                    step="0.01"
                    value={genForm.unit_price_yuan}
                    onChange={(e) => setGenForm({ ...genForm, unit_price_yuan: e.target.value })}
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label>币种</Label>
                <Select
                  value={genForm.currency}
                  onValueChange={(value) => setGenForm({ ...genForm, currency: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CNY">CNY</SelectItem>
                    <SelectItem value="USD">USD</SelectItem>
                    <SelectItem value="EUR">EUR</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="gen-notes">备注</Label>
              <Textarea
                id="gen-notes"
                rows={2}
                value={genForm.notes}
                onChange={(e) => setGenForm({ ...genForm, notes: e.target.value })}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGenDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={generatingSettlement}>
                {generatingSettlement ? '生成中...' : '生成草稿'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: 更新结算单状态 / 开票 / 打款 */}
      <Dialog
        open={Boolean(editingSettlement)}
        onOpenChange={(open) => !open && setEditingSettlement(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>更新结算单：{editingSettlement?.billing_period}</DialogTitle>
            <DialogDescription>
              {editingSettlement?.advertiser_brand} · 曝光 {editingSettlement?.impressions_billed} / 点击{' '}
              {editingSettlement?.clicks_billed}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpdateSettlement} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>结算状态</Label>
                <Select
                  value={settleUpdateForm.status}
                  onValueChange={(v) =>
                    setSettleUpdateForm({ ...settleUpdateForm, status: v as SettlementStatus })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">草稿 (draft)</SelectItem>
                    <SelectItem value="invoiced">已开票 (invoiced)</SelectItem>
                    <SelectItem value="paid">已打款 (paid)</SelectItem>
                    <SelectItem value="void">已作废 (void)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settle-amount">结算金额（元）</Label>
                <Input
                  id="settle-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={editingSettlement?.status !== 'draft'}
                  value={settleUpdateForm.amount_yuan}
                  onChange={(e) =>
                    setSettleUpdateForm({ ...settleUpdateForm, amount_yuan: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="settle-invoice">发票号</Label>
                <Input
                  id="settle-invoice"
                  placeholder="例如：INV-202701-001"
                  value={settleUpdateForm.invoice_no}
                  onChange={(e) =>
                    setSettleUpdateForm({ ...settleUpdateForm, invoice_no: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settle-paid-at">打款日期</Label>
                <Input
                  id="settle-paid-at"
                  type="date"
                  value={settleUpdateForm.paid_at}
                  onChange={(e) =>
                    setSettleUpdateForm({ ...settleUpdateForm, paid_at: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="settle-notes">财务备注</Label>
              <Textarea
                id="settle-notes"
                rows={2}
                value={settleUpdateForm.notes}
                onChange={(e) =>
                  setSettleUpdateForm({ ...settleUpdateForm, notes: e.target.value })
                }
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingSettlement(null)}>
                取消
              </Button>
              <Button type="submit" disabled={updatingSettlement}>
                {updatingSettlement ? '保存中...' : '保存更新'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdvertiserManagement;
