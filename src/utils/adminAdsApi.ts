import { supabase } from '@/integrations/supabase/client';
import type { AdSlotCode } from './adValidation';

export type AdvertiserReviewStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type AdvertiserStatus = 'active' | 'paused' | 'archived';
export type SettlementBillingModel = 'fixed' | 'cpm' | 'cpc';
export type SettlementStatus = 'draft' | 'invoiced' | 'paid' | 'void';
export type AdSlotRotationMode = 'weighted' | 'priority';
export type AdReviewStatus = 'pending' | 'approved' | 'rejected';
export type AdAnalyticsScope = 'all' | 'advertiser' | 'slot' | 'ad';

export interface AdminAdsPermissions {
  roles: string[];
  canRead: boolean;
  canManage: boolean;
  canManageSettlements: boolean;
}

export interface Advertiser {
  id: string;
  company_name: string;
  brand_name: string;
  industry: string | null;
  website_url: string | null;
  logo_url: string | null;
  license_no: string | null;
  license_doc_url: string | null;
  review_status: AdvertiserReviewStatus;
  review_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  contact_name: string;
  contact_email: string;
  contact_phone: string | null;
  contract_start: string | null;
  contract_end: string | null;
  total_budget_cents: number;
  spent_cents: number;
  currency: string;
  status: AdvertiserStatus;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  total_ads_count?: number;
  active_ads_count?: number;
}

export interface AdvertiserPayload {
  id?: string;
  company_name: string;
  brand_name: string;
  industry?: string | null;
  website_url?: string | null;
  logo_url?: string | null;
  license_no?: string | null;
  license_doc_url?: string | null;
  contact_name: string;
  contact_email: string;
  contact_phone?: string | null;
  contract_start?: string | null;
  contract_end?: string | null;
  total_budget_cents?: number;
  spent_cents?: number;
  currency?: string;
  status?: AdvertiserStatus;
  notes?: string | null;
}

export interface AdvertiserSettlement {
  id: string;
  advertiser_id: string;
  advertiser_brand?: string | null;
  advertiser_company?: string | null;
  billing_period: string;
  billing_model: SettlementBillingModel;
  impressions_billed: number;
  clicks_billed: number;
  amount_cents: number;
  currency: string;
  status: SettlementStatus;
  invoice_no: string | null;
  paid_at: string | null;
  operator_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface GenerateSettlementPayload {
  advertiser_id: string;
  billing_period: string;
  start_date: string;
  end_date: string;
  billing_model: SettlementBillingModel;
  unit_price_cents?: number;
  fixed_amount_cents?: number;
  currency?: string;
  notes?: string | null;
}

export interface UpdateSettlementPayload {
  id: string;
  status?: SettlementStatus;
  invoice_no?: string | null;
  paid_at?: string | null;
  amount_cents?: number;
  notes?: string | null;
}

export interface AdSlot {
  code: AdSlotCode;
  name: string;
  description: string | null;
  placement_page: string;
  recommended_width: number;
  recommended_height: number;
  max_ads_per_view: number;
  rotation_mode: AdSlotRotationMode;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  total_ads_count?: number;
  active_ads_count?: number;
}

export interface UpdateAdSlotPayload {
  code: AdSlotCode;
  name?: string;
  description?: string | null;
  is_active?: boolean;
  rotation_mode?: AdSlotRotationMode;
  max_ads_per_view?: number;
  recommended_width?: number;
  recommended_height?: number;
}

export interface AdvertisementRecord {
  id: string;
  title: string;
  content: string;
  image_url: string | null;
  target_url: string | null;
  slot_code: AdSlotCode;
  position: string;
  advertiser_id: string | null;
  advertiser_brand?: string | null;
  advertiser_company?: string | null;
  advertiser_review_status?: AdvertiserReviewStatus | null;
  slot_name?: string | null;
  slot_is_active?: boolean;
  weight: number;
  priority: number | null;
  review_status: AdReviewStatus;
  is_active: boolean;
  region: string | null;
  language: string | null;
  start_date: string | null;
  end_date: string | null;
  impressions: number;
  clicks: number;
  budget: number | null;
  spent: number | null;
  frequency_cap: number | null;
  ab_test_group: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdvertisementPayload {
  id?: string;
  title: string;
  content: string;
  slot_code: AdSlotCode;
  advertiser_id?: string | null;
  image_url?: string | null;
  target_url?: string | null;
  weight?: number;
  priority?: number;
  review_status?: AdReviewStatus;
  is_active?: boolean;
  start_date?: string | null;
  end_date?: string | null;
  budget?: number | null;
  frequency_cap?: number | null;
  region?: string | null;
  language?: string | null;
  ab_test_group?: string | null;
}

export interface AdAnalyticsSummary {
  totalImpressions: number;
  totalClicks: number;
  ctr: number;
  totalAdsCount: number;
  activeAdsCount: number;
  lifetimeImpressions: number;
  lifetimeClicks: number;
}

export interface AdAnalyticsTimePoint {
  date: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface AdAnalyticsBreakdownItem {
  name: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface AdAnalyticsSlotItem {
  slot_code: AdSlotCode;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface AdAnalyticsCreativeItem {
  ad_id: string;
  title: string;
  slot_code: AdSlotCode;
  advertiser_name: string | null;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface AdAnalyticsResponse {
  scope: AdAnalyticsScope;
  start_date: string;
  end_date: string;
  summary: AdAnalyticsSummary;
  timeSeries: AdAnalyticsTimePoint[];
  deviceBreakdown: AdAnalyticsBreakdownItem[];
  regionBreakdown: AdAnalyticsBreakdownItem[];
  slotBreakdown: AdAnalyticsSlotItem[];
  adBreakdown: AdAnalyticsCreativeItem[];
}

export interface AdManagementLogRecord {
  id: string;
  admin_id: string | null;
  admin_username?: string | null;
  action: string | null;
  ad_id: string | null;
  ad_title?: string | null;
  details: Record<string, unknown> | null;
  timestamp: string | null;
}

async function extractInvokeErrorMessage(error: unknown): Promise<string> {
  if (error && typeof error === 'object') {
    const errObj = error as { message?: string; context?: Response };
    if (errObj.context && typeof errObj.context.json === 'function') {
      try {
        const cloned = errObj.context.clone ? errObj.context.clone() : errObj.context;
        const body = (await cloned.json()) as { error?: string; message?: string };
        if (body?.error) return body.error;
        if (body?.message) return body.message;
      } catch {
        // Ignore non-JSON body and fall back to message.
      }
    }
    if (errObj.message) return errObj.message;
  }
  return '请求广告管理服务失败，请稍后重试';
}

export async function invokeAdminAds<T>(payload: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-ads', {
    body: payload,
  });

  if (error) {
    const message = await extractInvokeErrorMessage(error);
    throw new Error(message);
  }

  if (data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string') {
    throw new Error((data as { error: string }).error);
  }

  return data as T;
}

export async function getAdminAdsPermissions(): Promise<AdminAdsPermissions> {
  return invokeAdminAds<AdminAdsPermissions>({ action: 'get_permissions' });
}

export async function listAdvertisers(params?: {
  search?: string;
  review_status?: string;
  status?: string;
}): Promise<Advertiser[]> {
  const res = await invokeAdminAds<{ advertisers: Advertiser[] }>({
    action: 'list_advertisers',
    ...(params ?? {}),
  });
  return res.advertisers ?? [];
}

export async function createAdvertiser(payload: AdvertiserPayload): Promise<Advertiser> {
  const res = await invokeAdminAds<{ advertiser: Advertiser }>({
    action: 'create_advertiser',
    ...payload,
  });
  return res.advertiser;
}

export async function updateAdvertiser(payload: AdvertiserPayload & { id: string }): Promise<{
  advertiser: Advertiser;
  paused_ads_count: number;
}> {
  return invokeAdminAds({
    action: 'update_advertiser',
    ...payload,
  });
}

export async function reviewAdvertiser(payload: {
  id: string;
  review_status: AdvertiserReviewStatus;
  review_notes?: string | null;
}): Promise<{
  advertiser: Advertiser;
  paused_ads_count: number;
  paused_ad_ids: string[];
}> {
  return invokeAdminAds({
    action: 'review_advertiser',
    ...payload,
  });
}

export async function pauseAdvertiserAds(advertiserId: string): Promise<{
  advertiser_id: string;
  paused_ads_count: number;
  paused_ad_ids: string[];
}> {
  return invokeAdminAds({
    action: 'pause_advertiser_ads',
    advertiser_id: advertiserId,
  });
}

export async function listSettlements(params?: {
  advertiser_id?: string;
  status?: string;
  search?: string;
}): Promise<AdvertiserSettlement[]> {
  const res = await invokeAdminAds<{ settlements: AdvertiserSettlement[] }>({
    action: 'list_settlements',
    ...(params ?? {}),
  });
  return res.settlements ?? [];
}

export async function generateSettlement(
  payload: GenerateSettlementPayload,
): Promise<AdvertiserSettlement> {
  const res = await invokeAdminAds<{ settlement: AdvertiserSettlement }>({
    action: 'generate_settlement',
    ...payload,
  });
  return res.settlement;
}

export async function updateSettlement(
  payload: UpdateSettlementPayload,
): Promise<AdvertiserSettlement> {
  const res = await invokeAdminAds<{ settlement: AdvertiserSettlement }>({
    action: 'update_settlement',
    ...payload,
  });
  return res.settlement;
}

export async function listAdSlots(): Promise<AdSlot[]> {
  const res = await invokeAdminAds<{ slots: AdSlot[] }>({
    action: 'list_slots',
  });
  return res.slots ?? [];
}

export async function updateAdSlot(payload: UpdateAdSlotPayload): Promise<AdSlot> {
  const res = await invokeAdminAds<{ slot: AdSlot }>({
    action: 'update_slot',
    ...payload,
  });
  return res.slot;
}

export async function listAdvertisements(params?: {
  slot_code?: string;
  advertiser_id?: string;
  review_status?: string;
  is_active?: boolean;
  search?: string;
}): Promise<AdvertisementRecord[]> {
  const res = await invokeAdminAds<{ ads: AdvertisementRecord[] }>({
    action: 'list_ads',
    ...(params ?? {}),
  });
  return res.ads ?? [];
}

export async function createAdvertisement(
  payload: AdvertisementPayload,
): Promise<AdvertisementRecord> {
  const res = await invokeAdminAds<{ ad: AdvertisementRecord }>({
    action: 'create_ad',
    ...payload,
  });
  return res.ad;
}

export async function updateAdvertisement(
  payload: AdvertisementPayload & { id: string },
): Promise<AdvertisementRecord> {
  const res = await invokeAdminAds<{ ad: AdvertisementRecord }>({
    action: 'update_ad',
    ...payload,
  });
  return res.ad;
}

export async function toggleAdvertisement(
  id: string,
  isActive: boolean,
): Promise<AdvertisementRecord> {
  const res = await invokeAdminAds<{ ad: AdvertisementRecord }>({
    action: 'toggle_ad',
    id,
    is_active: isActive,
  });
  return res.ad;
}

export async function deleteAdvertisement(id: string): Promise<{
  deleted_id: string;
  image_url: string | null;
}> {
  return invokeAdminAds({
    action: 'delete_ad',
    id,
  });
}

export async function getAdAnalyticsReport(params: {
  scope: AdAnalyticsScope;
  advertiser_id?: string;
  slot_code?: AdSlotCode;
  ad_id?: string;
  start_date: string;
  end_date: string;
}): Promise<AdAnalyticsResponse> {
  return invokeAdminAds<AdAnalyticsResponse>({
    action: 'get_analytics',
    ...params,
  });
}

export async function listAdManagementLogs(params?: {
  action_filter?: string;
  search?: string;
  limit?: number;
}): Promise<AdManagementLogRecord[]> {
  const res = await invokeAdminAds<{ logs: AdManagementLogRecord[] }>({
    action: 'list_logs',
    ...(params ?? {}),
  });
  return res.logs ?? [];
}
