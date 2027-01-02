import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Building2,
  Edit,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  ImageIcon,
  LayoutGrid,
  Megaphone,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  X,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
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
import { deleteAdImage, uploadAdImage, validateAdImageFile } from '@/utils/adImageUpload';
import {
  createAdvertisement,
  deleteAdvertisement,
  getAdminAdsPermissions,
  listAdManagementLogs,
  listAdSlots,
  listAdvertisements,
  listAdvertisers,
  toggleAdvertisement,
  updateAdSlot,
  updateAdvertisement,
  type AdAnalyticsScope,
  type AdManagementLogRecord,
  type AdReviewStatus,
  type AdSlot,
  type AdSlotRotationMode,
  type AdminAdsPermissions,
  type AdvertisementRecord,
  type Advertiser,
} from '@/utils/adminAdsApi';
import {
  AD_SLOT_META,
  ALLOWED_AD_SLOTS,
  calculateCtr,
  getAdSlotLabel,
  isAllowedAdSlot,
  toDateTimeLocalValue,
  validateAdWeight,
  validateDateRange,
  validateHttpsUrl,
  type AdSlotCode,
} from '@/utils/adValidation';
import AdAnalyticsDashboard from './AdAnalyticsDashboard';
import AdvertiserManagement from './AdvertiserManagement';

export interface AdvertisingManagementProProps {
  /** Force read-only view even when the user holds write permissions. */
  readOnly?: boolean;
  /** Optional pre-resolved `ads.manage` permission. */
  canManage?: boolean;
  /** Optional pre-resolved `ads.settlements` permission. */
  canManageSettlements?: boolean;
  /** Whether to include the embedded Advertisers & Settlements tab (default: true). */
  showAdvertisersTab?: boolean;
}

interface AdFormState {
  title: string;
  content: string;
  slot_code: AdSlotCode;
  advertiser_id: string;
  target_url: string;
  image_url: string;
  weight: string;
  priority: string;
  review_status: AdReviewStatus;
  is_active: boolean;
  start_date: string;
  end_date: string;
  budget: string;
  frequency_cap: string;
  region: string;
  language: string;
  ab_test_group: string;
}

const EMPTY_AD_FORM: AdFormState = {
  title: '',
  content: '',
  slot_code: 'lobby_bottom',
  advertiser_id: '__direct__',
  target_url: '',
  image_url: '',
  weight: '100',
  priority: '0',
  review_status: 'approved',
  is_active: true,
  start_date: '',
  end_date: '',
  budget: '',
  frequency_cap: '',
  region: '',
  language: '',
  ab_test_group: '',
};

const AD_REVIEW_META: Record<
  AdReviewStatus,
  { label: string; variant: 'default' | 'secondary' | 'destructive' }
> = {
  approved: { label: '已通过', variant: 'default' },
  pending: { label: '待审核', variant: 'secondary' },
  rejected: { label: '已驳回', variant: 'destructive' },
};

const LOG_ACTION_LABELS: Record<string, string> = {
  ad_create: '创建创意',
  ad_update: '编辑创意',
  ad_enable: '启用创意',
  ad_disable: '停用创意',
  ad_delete: '删除创意',
  slot_update: '更新广告位',
  advertiser_create: '新建广告商',
  advertiser_update: '更新广告商',
  advertiser_review: '资质审核',
  advertiser_pause_all_ads: '一键暂停投放',
  settlement_generate: '生成结算单',
  settlement_update: '更新结算单',
};

const ROTATION_MODE_LABELS: Record<AdSlotRotationMode, string> = {
  weighted: '按权重轮播 (weighted)',
  priority: '按优先级轮播 (priority)',
};

export const AdvertisingManagementPro: React.FC<AdvertisingManagementProProps> = ({
  readOnly = false,
  canManage: canManageProp,
  canManageSettlements: canManageSettlementsProp,
  showAdvertisersTab = true,
}) => {
  const [permissions, setPermissions] = useState<AdminAdsPermissions | null>(null);
  const [permError, setPermError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>('ads');

  // Core data
  const [slots, setSlots] = useState<AdSlot[]>([]);
  const [ads, setAds] = useState<AdvertisementRecord[]>([]);
  const [advertisers, setAdvertisers] = useState<Advertiser[]>([]);
  const [logs, setLogs] = useState<AdManagementLogRecord[]>([]);

  const [loadingAds, setLoadingAds] = useState(true);
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Filters for ads
  const [adSearch, setAdSearch] = useState('');
  const [adSlotFilter, setAdSlotFilter] = useState<string>('all');
  const [adAdvertiserFilter, setAdAdvertiserFilter] = useState<string>('all');
  const [adReviewFilter, setAdReviewFilter] = useState<string>('all');

  // Filters for logs
  const [logActionFilter, setLogActionFilter] = useState<string>('all');
  const [logSearch, setLogSearch] = useState('');

  // Analytics deep-link state
  const [analyticsTarget, setAnalyticsTarget] = useState<{
    scope: AdAnalyticsScope;
    adId?: string;
    slotCode?: AdSlotCode;
  }>({ scope: 'all' });

  // Creative dialog
  const [adDialogOpen, setAdDialogOpen] = useState(false);
  const [editingAd, setEditingAd] = useState<AdvertisementRecord | null>(null);
  const [adForm, setAdForm] = useState<AdFormState>(EMPTY_AD_FORM);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>('');
  const [savingAd, setSavingAd] = useState(false);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<AdvertisementRecord | null>(null);
  const [deletingAd, setDeletingAd] = useState(false);

  // Slot edit dialog
  const [editingSlot, setEditingSlot] = useState<AdSlot | null>(null);
  const [slotForm, setSlotForm] = useState({
    name: '',
    description: '',
    is_active: true,
    rotation_mode: 'weighted' as AdSlotRotationMode,
    max_ads_per_view: '1',
    recommended_width: '728',
    recommended_height: '90',
  });
  const [savingSlot, setSavingSlot] = useState(false);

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
      setPermError(error instanceof Error ? error.message : '无权限访问广告管理系统');
      setPermissions({ roles: [], canRead: false, canManage: false, canManageSettlements: false });
    }
  }, [canManageProp, canManageSettlementsProp]);

  const fetchSlots = useCallback(async () => {
    setLoadingSlots(true);
    try {
      const data = await listAdSlots();
      setSlots(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载广告位配置失败');
    } finally {
      setLoadingSlots(false);
    }
  }, []);

  const fetchAdvertisersList = useCallback(async () => {
    try {
      const data = await listAdvertisers();
      setAdvertisers(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载广告商列表失败');
    }
  }, []);

  const fetchAds = useCallback(async () => {
    setLoadingAds(true);
    try {
      const data = await listAdvertisements({
        slot_code: adSlotFilter !== 'all' ? adSlotFilter : undefined,
        advertiser_id: adAdvertiserFilter !== 'all' ? adAdvertiserFilter : undefined,
        review_status: adReviewFilter !== 'all' ? adReviewFilter : undefined,
        search: adSearch.trim() || undefined,
      });
      setAds(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载广告创意失败');
    } finally {
      setLoadingAds(false);
    }
  }, [adSlotFilter, adAdvertiserFilter, adReviewFilter, adSearch]);

  const fetchLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const data = await listAdManagementLogs({
        action_filter: logActionFilter !== 'all' ? logActionFilter : undefined,
        search: logSearch.trim() || undefined,
        limit: 100,
      });
      setLogs(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载操作日志失败');
    } finally {
      setLoadingLogs(false);
    }
  }, [logActionFilter, logSearch]);

  useEffect(() => {
    void loadPermissions();
  }, [loadPermissions]);

  useEffect(() => {
    if (permissions?.canRead) {
      void Promise.all([fetchSlots(), fetchAdvertisersList()]);
    }
  }, [permissions?.canRead, fetchSlots, fetchAdvertisersList]);

  useEffect(() => {
    if (permissions?.canRead) {
      void fetchAds();
    }
  }, [permissions?.canRead, fetchAds]);

  useEffect(() => {
    if (permissions?.canRead && activeTab === 'logs') {
      void fetchLogs();
    }
  }, [permissions?.canRead, activeTab, fetchLogs]);

  const resetAdForm = () => {
    setEditingAd(null);
    setAdForm(EMPTY_AD_FORM);
    setImageFile(null);
    setImagePreview('');
  };

  const openCreateAdDialog = () => {
    resetAdForm();
    setAdDialogOpen(true);
  };

  const openEditAdDialog = (ad: AdvertisementRecord) => {
    setEditingAd(ad);
    setAdForm({
      title: ad.title,
      content: ad.content,
      slot_code: isAllowedAdSlot(ad.slot_code) ? ad.slot_code : 'lobby_bottom',
      advertiser_id: ad.advertiser_id || '__direct__',
      target_url: ad.target_url || '',
      image_url: ad.image_url || '',
      weight: String(ad.weight ?? 100),
      priority: String(ad.priority ?? 0),
      review_status: ad.review_status || 'approved',
      is_active: ad.is_active,
      start_date: toDateTimeLocalValue(ad.start_date),
      end_date: toDateTimeLocalValue(ad.end_date),
      budget: ad.budget != null ? String(ad.budget) : '',
      frequency_cap: ad.frequency_cap != null ? String(ad.frequency_cap) : '',
      region: ad.region || '',
      language: ad.language || '',
      ab_test_group: ad.ab_test_group || '',
    });
    setImageFile(null);
    setImagePreview(ad.image_url || '');
    setAdDialogOpen(true);
  };

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validation = validateAdImageFile(file);
    if (!validation.valid) {
      toast.error(validation.error || '图片文件校验失败');
      e.target.value = '';
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.readAsDataURL(file);
  };

  const handleClearImage = () => {
    setImageFile(null);
    setImagePreview('');
    setAdForm((prev) => ({ ...prev, image_url: '' }));
  };

  const handleSaveAd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanManage) {
      toast.error('当前账号仅有只读权限');
      return;
    }

    if (!isAllowedAdSlot(adForm.slot_code)) {
      toast.error('广告位仅限 4 个非核心响应式广告位，禁止使用 popup');
      return;
    }

    const urlCheck = validateHttpsUrl(adForm.target_url, { fieldLabel: '点击跳转链接' });
    if (!urlCheck.valid) {
      toast.error(urlCheck.error);
      return;
    }

    const weightCheck = validateAdWeight(adForm.weight);
    if (!weightCheck.valid) {
      toast.error(weightCheck.error);
      return;
    }

    const dateCheck = validateDateRange(adForm.start_date, adForm.end_date);
    if (!dateCheck.valid) {
      toast.error(dateCheck.error);
      return;
    }

    const budgetNum = adForm.budget.trim() ? Number(adForm.budget) : null;
    if (budgetNum !== null && (!Number.isFinite(budgetNum) || budgetNum < 0)) {
      toast.error('广告预算必须为非负数字');
      return;
    }

    const freqCapNum = adForm.frequency_cap.trim() ? Number(adForm.frequency_cap) : null;
    if (freqCapNum !== null && (!Number.isInteger(freqCapNum) || freqCapNum <= 0)) {
      toast.error('频次上限必须为正整数');
      return;
    }

    setSavingAd(true);
    let uploadedImageUrl: string | null = null;
    try {
      let finalImageUrl: string | null = adForm.image_url.trim() || null;
      if (imageFile) {
        uploadedImageUrl = await uploadAdImage(imageFile);
        finalImageUrl = uploadedImageUrl;
      }

      if (finalImageUrl) {
        const imgUrlCheck = validateHttpsUrl(finalImageUrl, { fieldLabel: '广告图片链接' });
        if (!imgUrlCheck.valid) {
          toast.error(imgUrlCheck.error);
          return;
        }
        finalImageUrl = imgUrlCheck.value;
      }

      const payload = {
        title: adForm.title.trim(),
        content: adForm.content.trim(),
        slot_code: adForm.slot_code,
        advertiser_id: adForm.advertiser_id === '__direct__' ? null : adForm.advertiser_id,
        image_url: finalImageUrl,
        target_url: urlCheck.value,
        weight: weightCheck.value,
        priority: adForm.priority.trim() ? Math.trunc(Number(adForm.priority)) : 0,
        review_status: adForm.review_status,
        is_active: adForm.is_active,
        start_date: dateCheck.start ? new Date(dateCheck.start).toISOString() : null,
        end_date: dateCheck.end ? new Date(dateCheck.end).toISOString() : null,
        budget: budgetNum,
        frequency_cap: freqCapNum,
        region: adForm.region.trim() || null,
        language: adForm.language.trim() || null,
        ab_test_group: adForm.ab_test_group.trim() || null,
      };

      const previousImageUrl = editingAd?.image_url ?? null;

      if (editingAd) {
        await updateAdvertisement({ id: editingAd.id, ...payload });
        toast.success('广告创意已更新');
        // Clean up replaced/removed bucket image in background
        if (previousImageUrl && previousImageUrl !== finalImageUrl) {
          void deleteAdImage(previousImageUrl).catch((err) => {
            console.warn('清理旧广告图片失败:', err);
          });
        }
      } else {
        await createAdvertisement(payload);
        toast.success('广告创意已创建');
      }

      setAdDialogOpen(false);
      resetAdForm();
      await Promise.all([fetchAds(), fetchSlots()]);
    } catch (error) {
      // Roll back freshly uploaded image if DB write failed
      if (uploadedImageUrl) {
        void deleteAdImage(uploadedImageUrl).catch(() => {});
      }
      toast.error(error instanceof Error ? error.message : '保存广告创意失败');
    } finally {
      setSavingAd(false);
    }
  };

  const handleToggleAd = async (ad: AdvertisementRecord) => {
    if (!effectiveCanManage) return;
    try {
      await toggleAdvertisement(ad.id, !ad.is_active);
      toast.success(!ad.is_active ? '广告已启用投放' : '广告已暂停投放');
      await Promise.all([fetchAds(), fetchSlots()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '切换广告状态失败');
    }
  };

  const handleConfirmDeleteAd = async () => {
    if (!deleteTarget || !effectiveCanManage) return;
    setDeletingAd(true);
    try {
      const res = await deleteAdvertisement(deleteTarget.id);
      if (res.image_url) {
        void deleteAdImage(res.image_url).catch((err) => {
          console.warn('删除广告关联图片失败:', err);
        });
      }
      toast.success('广告创意已删除');
      setDeleteTarget(null);
      await Promise.all([fetchAds(), fetchSlots()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除广告创意失败');
    } finally {
      setDeletingAd(false);
    }
  };

  const openEditSlotDialog = (slot: AdSlot) => {
    setEditingSlot(slot);
    setSlotForm({
      name: slot.name,
      description: slot.description ?? '',
      is_active: slot.is_active,
      rotation_mode: slot.rotation_mode === 'priority' ? 'priority' : 'weighted',
      max_ads_per_view: String(slot.max_ads_per_view ?? 1),
      recommended_width: String(slot.recommended_width ?? 728),
      recommended_height: String(slot.recommended_height ?? 90),
    });
  };

  const handleQuickToggleSlot = async (slot: AdSlot, nextActive: boolean) => {
    if (!effectiveCanManage) return;
    try {
      await updateAdSlot({ code: slot.code, is_active: nextActive });
      toast.success(`广告位「${slot.name}」已${nextActive ? '启用' : '停用'}`);
      await fetchSlots();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新广告位状态失败');
    }
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSlot || !effectiveCanManage) return;

    const maxAds = Number(slotForm.max_ads_per_view);
    const width = Number(slotForm.recommended_width);
    const height = Number(slotForm.recommended_height);

    if (!Number.isInteger(maxAds) || maxAds < 1 || maxAds > 3) {
      toast.error('单屏最大展示数量必须在 1 到 3 之间');
      return;
    }
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
      toast.error('推荐尺寸必须为正整数');
      return;
    }

    setSavingSlot(true);
    try {
      await updateAdSlot({
        code: editingSlot.code,
        name: slotForm.name.trim(),
        description: slotForm.description.trim() || null,
        is_active: slotForm.is_active,
        rotation_mode: slotForm.rotation_mode,
        max_ads_per_view: maxAds,
        recommended_width: width,
        recommended_height: height,
      });
      toast.success(`广告位「${slotForm.name.trim()}」配置已保存`);
      setEditingSlot(null);
      await fetchSlots();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存广告位配置失败');
    } finally {
      setSavingSlot(false);
    }
  };

  const handleJumpToCreativeAnalytics = (ad: AdvertisementRecord) => {
    setAnalyticsTarget({ scope: 'ad', adId: ad.id });
    setActiveTab('analytics');
  };

  const advertiserSummaryOptions = useMemo(
    () =>
      advertisers.map((a) => ({
        id: a.id,
        brand_name: a.brand_name,
        company_name: a.company_name,
      })),
    [advertisers],
  );

  const creativeSummaryOptions = useMemo(
    () =>
      ads.map((a) => ({
        id: a.id,
        title: a.title,
        slot_code: a.slot_code,
        advertiser_id: a.advertiser_id,
      })),
    [ads],
  );

  if (permissions && !permissions.canRead) {
    return (
      <Card>
        <CardContent className="py-12 text-center space-y-2">
          <ShieldAlert className="w-10 h-10 text-destructive mx-auto" />
          <p className="font-medium">无权限访问广告运营后台</p>
          <p className="text-sm text-muted-foreground">{permError || '需要 ads.read 权限'}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Megaphone className="w-6 h-6" />
            广告位与投放运营中心
            {(!effectiveCanManage || readOnly) && (
              <Badge variant="outline" className="text-xs font-normal">
                只读视图
              </Badge>
            )}
          </h1>
          <p className="text-sm text-muted-foreground">
            仅开放 4 个非核心响应式广告位（彻底禁止弹窗），所有写操作均经服务端 RBAC 鉴权并自动留痕
          </p>
        </div>
        {effectiveCanManage && activeTab === 'ads' && (
          <Button onClick={openCreateAdDialog}>
            <Plus className="w-4 h-4 mr-2" />
            创建广告创意
          </Button>
        )}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full space-y-4">
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="ads" className="gap-1.5">
            <Megaphone className="w-4 h-4" />
            广告创意管理 ({ads.length})
          </TabsTrigger>
          <TabsTrigger value="slots" className="gap-1.5">
            <LayoutGrid className="w-4 h-4" />
            广告位配置 ({slots.length})
          </TabsTrigger>
          {showAdvertisersTab && (
            <TabsTrigger value="advertisers" className="gap-1.5">
              <Building2 className="w-4 h-4" />
              广告商与结算 ({advertisers.length})
            </TabsTrigger>
          )}
          <TabsTrigger value="analytics" className="gap-1.5">
            <BarChart3 className="w-4 h-4" />
            数据报表
          </TabsTrigger>
          <TabsTrigger value="logs" className="gap-1.5">
            <History className="w-4 h-4" />
            操作日志
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: 广告创意管理 */}
        <TabsContent value="ads" className="space-y-4">
          <Card>
            <CardHeader className="space-y-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <CardTitle>广告创意列表</CardTitle>
                  <CardDescription>
                    跳转链接仅支持 https://，投放权重用于加权轮播；停用或驳回广告商时名下创意将自动暂停
                  </CardDescription>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchAds()}
                  disabled={loadingAds}
                >
                  <RefreshCw className={`w-4 h-4 mr-1.5 ${loadingAds ? 'animate-spin' : ''}`} />
                  刷新
                </Button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    className="pl-9"
                    placeholder="搜索标题、文案或链接..."
                    value={adSearch}
                    onChange={(e) => setAdSearch(e.target.value)}
                  />
                </div>
                <Select value={adSlotFilter} onValueChange={setAdSlotFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="按广告位筛选" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部 4 个广告位</SelectItem>
                    {ALLOWED_AD_SLOTS.map((code) => (
                      <SelectItem key={code} value={code}>
                        {AD_SLOT_META[code].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={adAdvertiserFilter} onValueChange={setAdAdvertiserFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="按广告主筛选" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部广告主</SelectItem>
                    {advertisers.map((adv) => (
                      <SelectItem key={adv.id} value={adv.id}>
                        {adv.brand_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={adReviewFilter} onValueChange={setAdReviewFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="按审核状态筛选" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部审核状态</SelectItem>
                    <SelectItem value="approved">已通过</SelectItem>
                    <SelectItem value="pending">待审核</SelectItem>
                    <SelectItem value="rejected">已驳回</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>

            <CardContent>
              {loadingAds ? (
                <div className="py-10 text-center text-muted-foreground">正在加载广告创意...</div>
              ) : ads.length === 0 ? (
                <div className="py-10 text-center text-muted-foreground">
                  暂无符合条件的广告创意
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>创意信息</TableHead>
                        <TableHead>广告位</TableHead>
                        <TableHead>所属广告主</TableHead>
                        <TableHead>权重 / 优先级</TableHead>
                        <TableHead>状态与排期</TableHead>
                        <TableHead>展示 / 点击 / CTR</TableHead>
                        <TableHead className="text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {ads.map((ad) => {
                        const reviewMeta = AD_REVIEW_META[ad.review_status] ?? {
                          label: ad.review_status,
                          variant: 'secondary' as const,
                        };
                        const ctr = calculateCtr(ad.impressions, ad.clicks);
                        return (
                          <TableRow key={ad.id}>
                            <TableCell>
                              <div className="flex items-start gap-3">
                                {ad.image_url ? (
                                  <img
                                    src={ad.image_url}
                                    alt={ad.title}
                                    className="w-16 h-10 object-cover rounded border shrink-0 bg-muted"
                                  />
                                ) : (
                                  <div className="w-16 h-10 rounded border bg-muted flex items-center justify-center shrink-0">
                                    <ImageIcon className="w-4 h-4 text-muted-foreground" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="font-medium flex items-center gap-1.5">
                                    <span className="truncate max-w-[200px]" title={ad.title}>
                                      {ad.title}
                                    </span>
                                    {ad.target_url && (
                                      <a
                                        href={ad.target_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-muted-foreground hover:text-primary shrink-0"
                                        title={ad.target_url}
                                      >
                                        <ExternalLink className="w-3.5 h-3.5" />
                                      </a>
                                    )}
                                  </div>
                                  <p
                                    className="text-xs text-muted-foreground truncate max-w-[240px]"
                                    title={ad.content}
                                  >
                                    {ad.content}
                                  </p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{getAdSlotLabel(ad.slot_code)}</Badge>
                              <div className="text-xs text-muted-foreground mt-1">{ad.slot_code}</div>
                            </TableCell>
                            <TableCell>
                              {ad.advertiser_brand ? (
                                <div>
                                  <div className="text-sm font-medium">{ad.advertiser_brand}</div>
                                  {ad.advertiser_review_status &&
                                    ad.advertiser_review_status !== 'approved' && (
                                      <Badge variant="destructive" className="text-[10px] mt-0.5">
                                        广告主：{ad.advertiser_review_status}
                                      </Badge>
                                    )}
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground">平台直营 / 未绑定</span>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="text-sm">权重 {ad.weight}</div>
                              <div className="text-xs text-muted-foreground">
                                优先级 {ad.priority ?? 0}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge variant={ad.is_active ? 'default' : 'secondary'}>
                                  {ad.is_active ? '投放中' : '已暂停'}
                                </Badge>
                                <Badge variant={reviewMeta.variant}>{reviewMeta.label}</Badge>
                              </div>
                              <div className="text-xs text-muted-foreground mt-1">
                                {ad.start_date
                                  ? new Date(ad.start_date).toLocaleDateString('zh-CN')
                                  : '立即'}{' '}
                                ~{' '}
                                {ad.end_date
                                  ? new Date(ad.end_date).toLocaleDateString('zh-CN')
                                  : '长期'}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="text-sm font-medium">
                                {ad.impressions.toLocaleString()} / {ad.clicks.toLocaleString()}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                CTR {ctr.toFixed(2)}%
                                {ad.budget != null ? ` · 预算 ¥${ad.budget}` : ''}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  title="查看该创意报表"
                                  onClick={() => handleJumpToCreativeAnalytics(ad)}
                                >
                                  <BarChart3 className="w-4 h-4" />
                                </Button>
                                {effectiveCanManage && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      title={ad.is_active ? '暂停投放' : '启用投放'}
                                      onClick={() => void handleToggleAd(ad)}
                                    >
                                      {ad.is_active ? (
                                        <EyeOff className="w-4 h-4" />
                                      ) : (
                                        <Eye className="w-4 h-4" />
                                      )}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      title="编辑创意"
                                      onClick={() => openEditAdDialog(ad)}
                                    >
                                      <Edit className="w-4 h-4" />
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      title="删除创意"
                                      className="text-destructive hover:text-destructive"
                                      onClick={() => setDeleteTarget(ad)}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </TableCell>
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

        {/* Tab 2: 广告位配置（严格仅 4 个非核心位） */}
        <TabsContent value="slots" className="space-y-4">
          <Alert>
            <LayoutGrid className="h-4 w-4" />
            <AlertDescription>
              体验红线：全站仅开放 4 个非核心响应式广告位（大厅底部、排行榜侧边/底部、赛后结算卡片、个人中心底部）。已彻底移除{' '}
              <code>popup</code> 弹窗广告位，严禁在 10 列落块对局过程中展示任何广告。
            </AlertDescription>
          </Alert>

          {loadingSlots ? (
            <div className="py-10 text-center text-muted-foreground">正在加载广告位配置...</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {slots.map((slot) => (
                <Card key={slot.code} className={!slot.is_active ? 'opacity-75' : ''}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <CardTitle className="text-lg flex items-center gap-2">
                          {slot.name}
                          <Badge variant={slot.is_active ? 'default' : 'secondary'}>
                            {slot.is_active ? '已启用' : '已停用'}
                          </Badge>
                        </CardTitle>
                        <CardDescription className="mt-1">
                          编码：<code>{slot.code}</code> · 页面：{slot.placement_page}
                        </CardDescription>
                      </div>
                      {effectiveCanManage && (
                        <Switch
                          checked={slot.is_active}
                          onCheckedChange={(checked) => void handleQuickToggleSlot(slot, checked)}
                          aria-label={`切换 ${slot.name} 启停状态`}
                        />
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      {slot.description || AD_SLOT_META[slot.code]?.description}
                    </p>
                    <div className="grid grid-cols-3 gap-2 text-xs bg-muted/40 rounded-md p-3">
                      <div>
                        <div className="text-muted-foreground">推荐尺寸</div>
                        <div className="font-medium mt-0.5">
                          {slot.recommended_width} × {slot.recommended_height}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">轮播策略</div>
                        <div className="font-medium mt-0.5">
                          {slot.rotation_mode === 'priority' ? '优先级 (priority)' : '加权 (weighted)'}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">单屏上限 / 创意</div>
                        <div className="font-medium mt-0.5">
                          最多 {slot.max_ads_per_view} 条 · 活跃 {slot.active_ads_count ?? 0}/
                          {slot.total_ads_count ?? 0}
                        </div>
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAnalyticsTarget({ scope: 'slot', slotCode: slot.code });
                          setActiveTab('analytics');
                        }}
                      >
                        <BarChart3 className="w-3.5 h-3.5 mr-1.5" />
                        位点报表
                      </Button>
                      {effectiveCanManage && (
                        <Button size="sm" variant="secondary" onClick={() => openEditSlotDialog(slot)}>
                          <Settings2 className="w-3.5 h-3.5 mr-1.5" />
                          编辑配置
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab 3: 广告商与结算 */}
        {showAdvertisersTab && (
          <TabsContent value="advertisers">
            <AdvertiserManagement
              readOnly={readOnly}
              canManage={effectiveCanManage}
              canManageSettlements={effectiveCanManageSettlements}
              onDataChanged={() => {
                void Promise.all([fetchAdvertisersList(), fetchAds(), fetchSlots()]);
              }}
            />
          </TabsContent>
        )}

        {/* Tab 4: 数据报表 */}
        <TabsContent value="analytics">
          <AdAnalyticsDashboard
            initialScope={analyticsTarget.scope}
            initialAdId={analyticsTarget.adId}
            initialSlotCode={analyticsTarget.slotCode}
            ads={creativeSummaryOptions}
            advertisers={advertiserSummaryOptions}
          />
        </TabsContent>

        {/* Tab 5: 操作日志 */}
        <TabsContent value="logs" className="space-y-4">
          <Card>
            <CardHeader className="space-y-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <CardTitle>广告运营操作审计日志</CardTitle>
                  <CardDescription>
                    所有广告商、结算单、广告位及创意的写操作均自动写入 ad_management_logs 与 admin_activity_logs
                  </CardDescription>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchLogs()}
                  disabled={loadingLogs}
                >
                  <RefreshCw className={`w-4 h-4 mr-1.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                  刷新
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="relative md:col-span-2">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    className="pl-9"
                    placeholder="搜索操作人、创意标题、广告位编码或详情关键字..."
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                  />
                </div>
                <Select value={logActionFilter} onValueChange={setLogActionFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="按操作类型筛选" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部操作类型</SelectItem>
                    {Object.entries(LOG_ACTION_LABELS).map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label} ({key})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {loadingLogs ? (
                <div className="py-10 text-center text-muted-foreground">正在加载操作日志...</div>
              ) : logs.length === 0 ? (
                <div className="py-10 text-center text-muted-foreground">暂无操作日志记录</div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>时间</TableHead>
                        <TableHead>操作人</TableHead>
                        <TableHead>操作类型</TableHead>
                        <TableHead>关联创意</TableHead>
                        <TableHead>变更详情</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {logs.map((log) => (
                        <TableRow key={log.id}>
                          <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                            {log.timestamp ? new Date(log.timestamp).toLocaleString('zh-CN') : '-'}
                          </TableCell>
                          <TableCell className="text-sm font-medium">
                            {log.admin_username || log.admin_id?.slice(0, 8) || '-'}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {(log.action && LOG_ACTION_LABELS[log.action]) || log.action || '未知'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm">
                            {log.ad_title || (log.ad_id ? log.ad_id.slice(0, 8) : '-')}
                          </TableCell>
                          <TableCell className="text-xs font-mono text-muted-foreground max-w-[360px] truncate">
                            {log.details ? JSON.stringify(log.details) : '{}'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Dialog: 创建 / 编辑广告创意 */}
      <Dialog
        open={adDialogOpen}
        onOpenChange={(open) => {
          setAdDialogOpen(open);
          if (!open) resetAdForm();
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingAd ? '编辑广告创意' : '创建广告创意'}</DialogTitle>
            <DialogDescription>
              仅支持 4 个非核心响应式广告位；跳转链接须为 https://；素材支持 PNG/JPG/WebP/GIF（≤5MB，禁止 SVG）
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveAd} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ad-title">广告标题 *</Label>
                <Input
                  id="ad-title"
                  required
                  value={adForm.title}
                  onChange={(e) => setAdForm({ ...adForm, title: e.target.value })}
                  placeholder="输入简洁明确的推广标题"
                />
              </div>
              <div className="space-y-1.5">
                <Label>关联广告主</Label>
                <Select
                  value={adForm.advertiser_id}
                  onValueChange={(value) => setAdForm({ ...adForm, advertiser_id: value })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择广告主" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__direct__">平台直营（不绑定广告主）</SelectItem>
                    {advertisers.map((adv) => (
                      <SelectItem key={adv.id} value={adv.id}>
                        {adv.brand_name}（{adv.review_status === 'approved' ? '已过审' : adv.review_status}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ad-content">广告文案 *</Label>
              <Textarea
                id="ad-content"
                required
                rows={3}
                value={adForm.content}
                onChange={(e) => setAdForm({ ...adForm, content: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ad-image-input">素材图片（PNG / JPG / WebP / GIF，最大 5MB）</Label>
              <Input
                id="ad-image-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleImageFileChange}
              />
              {imagePreview && (
                <div className="relative mt-2 inline-block">
                  <img
                    src={imagePreview}
                    alt="素材预览"
                    className="max-h-36 rounded border object-contain bg-muted"
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="destructive"
                    className="h-6 w-6 absolute -top-2 -right-2"
                    onClick={handleClearImage}
                    title="移除图片"
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label>投放广告位 *</Label>
                <Select
                  value={adForm.slot_code}
                  onValueChange={(value) => setAdForm({ ...adForm, slot_code: value as AdSlotCode })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALLOWED_AD_SLOTS.map((code) => (
                      <SelectItem key={code} value={code}>
                        {AD_SLOT_META[code].label} ({AD_SLOT_META[code].defaultSize})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ad-weight">轮播权重 (1~1000) *</Label>
                <Input
                  id="ad-weight"
                  type="number"
                  min={1}
                  max={1000}
                  required
                  value={adForm.weight}
                  onChange={(e) => setAdForm({ ...adForm, weight: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ad-priority">优先级</Label>
                <Input
                  id="ad-priority"
                  type="number"
                  value={adForm.priority}
                  onChange={(e) => setAdForm({ ...adForm, priority: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ad-target-url">点击跳转链接（仅限 https://，可留空）</Label>
                <Input
                  id="ad-target-url"
                  type="url"
                  placeholder="https://example.com/campaign"
                  value={adForm.target_url}
                  onChange={(e) => setAdForm({ ...adForm, target_url: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>创意审核状态</Label>
                <Select
                  value={adForm.review_status}
                  onValueChange={(value) =>
                    setAdForm({ ...adForm, review_status: value as AdReviewStatus })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="approved">已通过 (approved)</SelectItem>
                    <SelectItem value="pending">待审核 (pending)</SelectItem>
                    <SelectItem value="rejected">已驳回 (rejected)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ad-start">排期开始时间（留空立即生效）</Label>
                <Input
                  id="ad-start"
                  type="datetime-local"
                  value={adForm.start_date}
                  onChange={(e) => setAdForm({ ...adForm, start_date: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ad-end">排期结束时间（留空长期有效）</Label>
                <Input
                  id="ad-end"
                  type="datetime-local"
                  value={adForm.end_date}
                  onChange={(e) => setAdForm({ ...adForm, end_date: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ad-budget">创意预算（元）</Label>
                <Input
                  id="ad-budget"
                  type="number"
                  min="0"
                  step="0.01"
                  value={adForm.budget}
                  onChange={(e) => setAdForm({ ...adForm, budget: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ad-freq">单日频次上限</Label>
                <Input
                  id="ad-freq"
                  type="number"
                  min="1"
                  value={adForm.frequency_cap}
                  onChange={(e) => setAdForm({ ...adForm, frequency_cap: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ad-region">定向地区</Label>
                <Input
                  id="ad-region"
                  placeholder="CN, US"
                  value={adForm.region}
                  onChange={(e) => setAdForm({ ...adForm, region: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ad-lang">定向语言</Label>
                <Input
                  id="ad-lang"
                  placeholder="zh, en"
                  value={adForm.language}
                  onChange={(e) => setAdForm({ ...adForm, language: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
              <div className="space-y-1.5">
                <Label htmlFor="ad-ab">A/B 测试分组</Label>
                <Input
                  id="ad-ab"
                  placeholder="A / B"
                  value={adForm.ab_test_group}
                  onChange={(e) => setAdForm({ ...adForm, ab_test_group: e.target.value })}
                />
              </div>
              <div className="flex items-center space-x-2 pt-5">
                <Switch
                  id="ad-is-active"
                  checked={adForm.is_active}
                  onCheckedChange={(checked) => setAdForm({ ...adForm, is_active: checked })}
                />
                <Label htmlFor="ad-is-active">启用投放（仅当广告主与创意均过审时展示）</Label>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={savingAd}>
                {savingAd ? '保存中...' : editingAd ? '保存修改' : '创建创意'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: 编辑广告位配置 */}
      <Dialog open={Boolean(editingSlot)} onOpenChange={(open) => !open && setEditingSlot(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑广告位配置：{editingSlot?.code}</DialogTitle>
            <DialogDescription>
              调整该非核心响应式广告位的启停状态、轮播策略、单屏展示上限与说明文案
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveSlot} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="slot-name">显示名称 *</Label>
              <Input
                id="slot-name"
                required
                value={slotForm.name}
                onChange={(e) => setSlotForm({ ...slotForm, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="slot-desc">描述说明</Label>
              <Textarea
                id="slot-desc"
                rows={3}
                value={slotForm.description}
                onChange={(e) => setSlotForm({ ...slotForm, description: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>轮播策略</Label>
                <Select
                  value={slotForm.rotation_mode}
                  onValueChange={(v) =>
                    setSlotForm({ ...slotForm, rotation_mode: v as AdSlotRotationMode })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weighted">{ROTATION_MODE_LABELS.weighted}</SelectItem>
                    <SelectItem value="priority">{ROTATION_MODE_LABELS.priority}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="slot-max">单屏最大展示数 (1~3)</Label>
                <Input
                  id="slot-max"
                  type="number"
                  min={1}
                  max={3}
                  value={slotForm.max_ads_per_view}
                  onChange={(e) => setSlotForm({ ...slotForm, max_ads_per_view: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="slot-width">推荐宽度 (px)</Label>
                <Input
                  id="slot-width"
                  type="number"
                  min={1}
                  value={slotForm.recommended_width}
                  onChange={(e) => setSlotForm({ ...slotForm, recommended_width: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="slot-height">推荐高度 (px)</Label>
                <Input
                  id="slot-height"
                  type="number"
                  min={1}
                  value={slotForm.recommended_height}
                  onChange={(e) => setSlotForm({ ...slotForm, recommended_height: e.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center space-x-2">
              <Switch
                id="slot-active"
                checked={slotForm.is_active}
                onCheckedChange={(checked) => setSlotForm({ ...slotForm, is_active: checked })}
              />
              <Label htmlFor="slot-active">启用该广告位</Label>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingSlot(null)}>
                取消
              </Button>
              <Button type="submit" disabled={savingSlot}>
                {savingSlot ? '保存中...' : '保存配置'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* AlertDialog: 删除创意确认 */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除广告创意？</AlertDialogTitle>
            <AlertDialogDescription>
              即将永久删除广告「{deleteTarget?.title}」并清理关联存储图片，该操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingAd}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmDeleteAd()} disabled={deletingAd}>
              {deletingAd ? '删除中...' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default AdvertisingManagementPro;
