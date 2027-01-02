import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  corsHeaders,
  HttpError,
  jsonResponse,
  readJsonBodyLimited,
  requireAdminPermission,
  writeAdminAuditLog,
} from '../_shared/security.ts';

const ALLOWED_SLOTS = [
  'lobby_bottom',
  'leaderboard_sidebar',
  'post_match_card',
  'profile_banner',
] as const;

type AllowedSlotCode = (typeof ALLOWED_SLOTS)[number];

const ALLOWED_SLOT_SET = new Set<string>(ALLOWED_SLOTS);
const ADVERTISER_REVIEW_STATUSES = new Set(['pending', 'approved', 'rejected', 'suspended']);
const ADVERTISER_STATUSES = new Set(['active', 'paused', 'archived']);
const SETTLEMENT_MODELS = new Set(['fixed', 'cpm', 'cpc']);
const SETTLEMENT_STATUSES = new Set(['draft', 'invoiced', 'paid', 'void']);
const AD_REVIEW_STATUSES = new Set(['pending', 'approved', 'rejected']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError('Invalid JSON payload', 400);
  }
  return value as Record<string, unknown>;
}

function asOptionalTrimmedString(value: unknown, maxLen = 500): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new HttpError('Invalid string parameter', 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function asRequiredTrimmedString(value: unknown, fieldName: string, maxLen = 500): string {
  const str = asOptionalTrimmedString(value, maxLen);
  if (!str) {
    throw new HttpError(`${fieldName}不能为空`, 400);
  }
  return str;
}

function assertUuid(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw new HttpError(`无效的 ${fieldName}`, 400);
  }
  return value.trim();
}

function validateOptionalUuid(value: unknown, fieldName: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && !value.trim()) return null;
  return assertUuid(value, fieldName);
}

function validateHttpsUrl(value: unknown, fieldName: string): string | null {
  const trimmed = asOptionalTrimmedString(value, 2048);
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(`${fieldName} 必须是有效的 https:// 链接`, 400);
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname) {
    throw new HttpError(`${fieldName} 仅允许使用 https:// 协议`, 400);
  }
  return trimmed;
}

function validateAllowedSlotCode(value: unknown): AllowedSlotCode {
  if (typeof value !== 'string') {
    throw new HttpError('广告位编码无效', 400);
  }
  const code = value.trim();
  if (code === 'popup') {
    throw new HttpError('禁止创建或启用 popup 弹窗广告位', 400);
  }
  if (!ALLOWED_SLOT_SET.has(code)) {
    throw new HttpError(`不支持的广告位: ${code}，仅允许 ${ALLOWED_SLOTS.join(', ')}`, 400);
  }
  return code as AllowedSlotCode;
}

function normalizeNullableIsoTimestamp(value: unknown, fieldName: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new HttpError(`${fieldName} 格式无效`, 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(`${fieldName} 不是合法的日期时间`, 400);
  }
  return parsed.toISOString();
}

function normalizeNullableDateOnly(value: unknown, fieldName: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new HttpError(`${fieldName} 格式无效`, 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!DATE_ONLY_RE.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new HttpError(`${fieldName} 必须是 YYYY-MM-DD 格式`, 400);
    }
    return parsed.toISOString().slice(0, 10);
  }
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(`${fieldName} 日期无效`, 400);
  }
  return trimmed;
}

function parseRangeBoundary(value: unknown, boundary: 'start' | 'end', fallback: Date): string {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return fallback.toISOString();
  }
  if (typeof value !== 'string') {
    throw new HttpError('时间区间格式无效', 400);
  }
  const trimmed = value.trim();
  if (DATE_ONLY_RE.test(trimmed)) {
    const suffix = boundary === 'start' ? 'T00:00:00.000Z' : 'T23:59:59.999Z';
    const dt = new Date(`${trimmed}${suffix}`);
    if (Number.isNaN(dt.getTime())) {
      throw new HttpError('日期区间无效', 400);
    }
    return dt.toISOString();
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) {
    throw new HttpError('时间区间无效', 400);
  }
  return dt.toISOString();
}

function parseNonNegativeInt(value: unknown, fieldName: string, defaultVal = 0): number {
  if (value === undefined || value === null || value === '') return defaultVal;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
    throw new HttpError(`${fieldName} 必须是非负整数`, 400);
  }
  return num;
}

function parseOptionalNonNegativeNumber(value: unknown, fieldName: string): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new HttpError(`${fieldName} 必须是非负数字`, 400);
  }
  return Math.round(num * 100) / 100;
}

function parseWeight(value: unknown, defaultVal = 100): number {
  if (value === undefined || value === null || value === '') return defaultVal;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 1000) {
    throw new HttpError('权重 weight 必须是 1 到 1000 之间的正整数', 400);
  }
  return num;
}

function normalizeRotationMode(value: unknown): 'weighted' | 'priority' {
  if (typeof value !== 'string') {
    throw new HttpError('轮播策略无效', 400);
  }
  const trimmed = value.trim();
  if (trimmed === 'weighted') return 'weighted';
  if (trimmed === 'priority' || trimmed === 'round_robin') return 'priority';
  throw new HttpError('轮播策略仅支持 weighted 或 priority', 400);
}

async function requireSettlementWritePermission(req: Request) {
  try {
    return await requireAdminPermission(req, 'ads.settlements');
  } catch (err) {
    if (err instanceof HttpError && err.status === 403) {
      return await requireAdminPermission(req, 'ads.manage');
    }
    throw err;
  }
}

async function writeDualAdAuditLog(
  serviceSupabase: SupabaseClient,
  params: {
    adminUserId: string;
    action: string;
    adId?: string | null;
    targetLabel?: string | null;
    details?: Record<string, unknown>;
    req: Request;
  },
): Promise<void> {
  const { error: adLogError } = await serviceSupabase.from('ad_management_logs').insert({
    admin_id: params.adminUserId,
    action: params.action,
    ad_id: params.adId ?? null,
    details: params.details ?? {},
  });
  if (adLogError) {
    console.error('[admin-ads] failed to write ad_management_logs:', adLogError);
  }

  await writeAdminAuditLog(serviceSupabase, {
    adminUserId: params.adminUserId,
    actionType: `ads.${params.action}`,
    targetUsername: params.targetLabel ?? null,
    details: {
      ad_id: params.adId ?? null,
      ...(params.details ?? {}),
    },
    req: params.req,
  });
}

async function pauseAllAdsForAdvertiser(
  serviceSupabase: SupabaseClient,
  advertiserId: string,
): Promise<{ pausedCount: number; pausedAdIds: string[] }> {
  const { data: activeAds, error: fetchError } = await serviceSupabase
    .from('advertisements')
    .select('id')
    .eq('advertiser_id', advertiserId)
    .eq('is_active', true);

  if (fetchError) {
    throw new HttpError(`查询广告商名下投放广告失败: ${fetchError.message}`, 500);
  }

  const ids = (activeAds ?? []).map((row: { id: string }) => row.id);
  if (ids.length === 0) {
    return { pausedCount: 0, pausedAdIds: [] };
  }

  const { error: updateError } = await serviceSupabase
    .from('advertisements')
    .update({ is_active: false })
    .in('id', ids);

  if (updateError) {
    throw new HttpError(`暂停广告商投放失败: ${updateError.message}`, 500);
  }

  return { pausedCount: ids.length, pausedAdIds: ids };
}

interface AnalyticsEventRow {
  ad_id: string | null;
  slot_code: string | null;
  device_type: string | null;
  region: string | null;
  timestamp: string | null;
}

async function fetchEventsInRange(
  serviceSupabase: SupabaseClient,
  table: 'ad_impressions' | 'ad_clicks',
  adIds: string[],
  startIso: string,
  endIso: string,
): Promise<AnalyticsEventRow[]> {
  if (adIds.length === 0) return [];
  const pageSize = 1000;
  const maxRows = 30000;
  const results: AnalyticsEventRow[] = [];

  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await serviceSupabase
      .from(table)
      .select('ad_id, slot_code, device_type, region, timestamp')
      .in('ad_id', adIds)
      .gte('timestamp', startIso)
      .lte('timestamp', endIso)
      .order('timestamp', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new HttpError(`查询广告统计事件失败: ${error.message}`, 500);
    }
    const batch = (data ?? []) as AnalyticsEventRow[];
    results.push(...batch);
    if (batch.length < pageSize) break;
  }

  return results;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    let rawBody: unknown;
    try {
      rawBody = await readJsonBodyLimited(req, 512_000);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError('请求体不是合法的 JSON', 400);
    }

    const body = asRecord(rawBody);
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    if (!action) {
      throw new HttpError('缺少 action 参数', 400);
    }

    // ------------------------------------------------------------------------
    // 0. Permissions probe
    // ------------------------------------------------------------------------
    if (action === 'get_permissions') {
      const { user, serviceSupabase, roles } = await requireAdminPermission(req, 'ads.read');
      const [manageRes, settleRes] = await Promise.all([
        serviceSupabase.rpc('has_permission', { _user_id: user.id, _perm: 'ads.manage' }),
        serviceSupabase.rpc('has_permission', { _user_id: user.id, _perm: 'ads.settlements' }),
      ]);
      const canManage = manageRes.data === true;
      const canManageSettlements = settleRes.data === true || canManage;
      return jsonResponse({
        roles,
        canRead: true,
        canManage,
        canManageSettlements,
      });
    }

    // ------------------------------------------------------------------------
    // 1. Advertisers (advertisers)
    // ------------------------------------------------------------------------
    if (action === 'list_advertisers') {
      const { serviceSupabase } = await requireAdminPermission(req, 'ads.read');
      const reviewStatusFilter = asOptionalTrimmedString(body.review_status, 32);
      const statusFilter = asOptionalTrimmedString(body.status, 32);
      const search = (asOptionalTrimmedString(body.search, 120) ?? '').toLowerCase();

      let query = serviceSupabase
        .from('advertisers')
        .select('*')
        .order('created_at', { ascending: false });

      if (reviewStatusFilter && reviewStatusFilter !== 'all') {
        if (!ADVERTISER_REVIEW_STATUSES.has(reviewStatusFilter)) {
          throw new HttpError('无效的审核状态筛选', 400);
        }
        query = query.eq('review_status', reviewStatusFilter);
      }
      if (statusFilter && statusFilter !== 'all') {
        if (!ADVERTISER_STATUSES.has(statusFilter)) {
          throw new HttpError('无效的合作状态筛选', 400);
        }
        query = query.eq('status', statusFilter);
      }

      const { data: advertisers, error } = await query;
      if (error) {
        throw new HttpError(`加载广告商列表失败: ${error.message}`, 500);
      }

      const { data: adCounts } = await serviceSupabase
        .from('advertisements')
        .select('advertiser_id, is_active')
        .not('advertiser_id', 'is', null);

      const countMap = new Map<string, { total: number; active: number }>();
      for (const row of (adCounts ?? []) as Array<{ advertiser_id: string | null; is_active: boolean }>) {
        if (!row.advertiser_id) continue;
        const entry = countMap.get(row.advertiser_id) ?? { total: 0, active: 0 };
        entry.total += 1;
        if (row.is_active) entry.active += 1;
        countMap.set(row.advertiser_id, entry);
      }

      let rows = (advertisers ?? []).map((adv: Record<string, unknown>) => {
        const counts = countMap.get(String(adv.id)) ?? { total: 0, active: 0 };
        return {
          ...adv,
          total_ads_count: counts.total,
          active_ads_count: counts.active,
        };
      });

      if (search) {
        rows = rows.filter((adv) => {
          const hay = [
            adv.company_name,
            adv.brand_name,
            adv.industry,
            adv.contact_name,
            adv.contact_email,
            adv.contact_phone,
            adv.license_no,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(search);
        });
      }

      return jsonResponse({ advertisers: rows });
    }

    if (action === 'create_advertiser') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const company_name = asRequiredTrimmedString(body.company_name, '企业名称', 200);
      const brand_name = asRequiredTrimmedString(body.brand_name, '品牌名称', 200);
      const contact_name = asRequiredTrimmedString(body.contact_name, '联系人姓名', 120);
      const contact_email = asRequiredTrimmedString(body.contact_email, '联系人邮箱', 200);
      if (!EMAIL_RE.test(contact_email)) {
        throw new HttpError('联系人邮箱格式无效', 400);
      }

      const industry = asOptionalTrimmedString(body.industry, 120);
      const website_url = validateHttpsUrl(body.website_url, '官网链接');
      const logo_url = validateHttpsUrl(body.logo_url, 'Logo 链接');
      const license_no = asOptionalTrimmedString(body.license_no, 120);
      const license_doc_url = validateHttpsUrl(body.license_doc_url, '资质文件链接');
      const contact_phone = asOptionalTrimmedString(body.contact_phone, 64);
      const contract_start = normalizeNullableDateOnly(body.contract_start, '合同开始日期');
      const contract_end = normalizeNullableDateOnly(body.contract_end, '合同结束日期');
      if (contract_start && contract_end && contract_end < contract_start) {
        throw new HttpError('合同结束日期不能早于开始日期', 400);
      }

      const total_budget_cents = parseNonNegativeInt(body.total_budget_cents, '合同预算（分）', 0);
      const spent_cents = parseNonNegativeInt(body.spent_cents, '已消耗金额（分）', 0);
      const currency = (asOptionalTrimmedString(body.currency, 3) ?? 'CNY').toUpperCase();
      if (!CURRENCY_RE.test(currency)) {
        throw new HttpError('币种必须为 3 位大写字母（如 CNY、USD）', 400);
      }

      const status = asOptionalTrimmedString(body.status, 32) ?? 'active';
      if (!ADVERTISER_STATUSES.has(status)) {
        throw new HttpError('广告商状态无效', 400);
      }
      const notes = asOptionalTrimmedString(body.notes, 2000);

      const { data: created, error } = await serviceSupabase
        .from('advertisers')
        .insert({
          company_name,
          brand_name,
          industry,
          website_url,
          logo_url,
          license_no,
          license_doc_url,
          review_status: 'pending',
          contact_name,
          contact_email,
          contact_phone,
          contract_start,
          contract_end,
          total_budget_cents,
          spent_cents,
          currency,
          status,
          notes,
          created_by: user.id,
        })
        .select('*')
        .single();

      if (error || !created) {
        throw new HttpError(`创建广告商失败: ${error?.message ?? 'unknown'}`, 500);
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'advertiser_create',
        targetLabel: brand_name,
        details: {
          advertiser_id: created.id,
          company_name,
          brand_name,
          total_budget_cents,
          currency,
        },
        req,
      });

      return jsonResponse({ advertiser: created }, 201);
    }

    if (action === 'update_advertiser') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const id = assertUuid(body.id, 'advertiser_id');

      const { data: existing, error: findErr } = await serviceSupabase
        .from('advertisers')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('广告商不存在', 404);
      }

      const company_name =
        body.company_name !== undefined
          ? asRequiredTrimmedString(body.company_name, '企业名称', 200)
          : existing.company_name;
      const brand_name =
        body.brand_name !== undefined
          ? asRequiredTrimmedString(body.brand_name, '品牌名称', 200)
          : existing.brand_name;
      const contact_name =
        body.contact_name !== undefined
          ? asRequiredTrimmedString(body.contact_name, '联系人姓名', 120)
          : existing.contact_name;
      const contact_email =
        body.contact_email !== undefined
          ? asRequiredTrimmedString(body.contact_email, '联系人邮箱', 200)
          : existing.contact_email;
      if (!EMAIL_RE.test(contact_email)) {
        throw new HttpError('联系人邮箱格式无效', 400);
      }

      const contract_start =
        body.contract_start !== undefined
          ? normalizeNullableDateOnly(body.contract_start, '合同开始日期')
          : existing.contract_start;
      const contract_end =
        body.contract_end !== undefined
          ? normalizeNullableDateOnly(body.contract_end, '合同结束日期')
          : existing.contract_end;
      if (contract_start && contract_end && contract_end < contract_start) {
        throw new HttpError('合同结束日期不能早于开始日期', 400);
      }

      const currency =
        body.currency !== undefined
          ? (asOptionalTrimmedString(body.currency, 3) ?? 'CNY').toUpperCase()
          : existing.currency;
      if (!CURRENCY_RE.test(currency)) {
        throw new HttpError('币种必须为 3 位大写字母', 400);
      }

      const status =
        body.status !== undefined
          ? asRequiredTrimmedString(body.status, '合作状态', 32)
          : existing.status;
      if (!ADVERTISER_STATUSES.has(status)) {
        throw new HttpError('合作状态无效', 400);
      }

      const updatePayload = {
        company_name,
        brand_name,
        industry:
          body.industry !== undefined ? asOptionalTrimmedString(body.industry, 120) : existing.industry,
        website_url:
          body.website_url !== undefined
            ? validateHttpsUrl(body.website_url, '官网链接')
            : existing.website_url,
        logo_url:
          body.logo_url !== undefined ? validateHttpsUrl(body.logo_url, 'Logo 链接') : existing.logo_url,
        license_no:
          body.license_no !== undefined
            ? asOptionalTrimmedString(body.license_no, 120)
            : existing.license_no,
        license_doc_url:
          body.license_doc_url !== undefined
            ? validateHttpsUrl(body.license_doc_url, '资质文件链接')
            : existing.license_doc_url,
        contact_name,
        contact_email,
        contact_phone:
          body.contact_phone !== undefined
            ? asOptionalTrimmedString(body.contact_phone, 64)
            : existing.contact_phone,
        contract_start,
        contract_end,
        total_budget_cents:
          body.total_budget_cents !== undefined
            ? parseNonNegativeInt(body.total_budget_cents, '合同预算（分）', 0)
            : existing.total_budget_cents,
        spent_cents:
          body.spent_cents !== undefined
            ? parseNonNegativeInt(body.spent_cents, '已消耗金额（分）', 0)
            : existing.spent_cents,
        currency,
        status,
        notes: body.notes !== undefined ? asOptionalTrimmedString(body.notes, 2000) : existing.notes,
      };

      const { data: updated, error: updErr } = await serviceSupabase
        .from('advertisers')
        .update(updatePayload)
        .eq('id', id)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new HttpError(`更新广告商失败: ${updErr?.message ?? 'unknown'}`, 500);
      }

      let pausedAdsCount = 0;
      if (status !== 'active' && existing.status === 'active') {
        const paused = await pauseAllAdsForAdvertiser(serviceSupabase, id);
        pausedAdsCount = paused.pausedCount;
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'advertiser_update',
        targetLabel: updated.brand_name,
        details: {
          advertiser_id: id,
          status,
          paused_ads_count: pausedAdsCount,
        },
        req,
      });

      return jsonResponse({ advertiser: updated, paused_ads_count: pausedAdsCount });
    }

    if (action === 'review_advertiser') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const id = assertUuid(body.id, 'advertiser_id');
      const review_status = asRequiredTrimmedString(body.review_status, '审核状态', 32);
      if (!ADVERTISER_REVIEW_STATUSES.has(review_status)) {
        throw new HttpError('审核状态仅支持 pending / approved / rejected / suspended', 400);
      }
      const review_notes = asOptionalTrimmedString(body.review_notes, 1000);

      const { data: existing, error: findErr } = await serviceSupabase
        .from('advertisers')
        .select('id, brand_name, review_status, status')
        .eq('id', id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('广告商不存在', 404);
      }

      const nextStatus =
        review_status === 'suspended'
          ? 'paused'
          : review_status === 'approved' && existing.status === 'paused'
            ? 'active'
            : existing.status;

      const { data: updated, error: updErr } = await serviceSupabase
        .from('advertisers')
        .update({
          review_status,
          review_notes,
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
          status: nextStatus,
        })
        .eq('id', id)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new HttpError(`更新审核状态失败: ${updErr?.message ?? 'unknown'}`, 500);
      }

      let pausedAdsCount = 0;
      let pausedAdIds: string[] = [];
      if (review_status === 'rejected' || review_status === 'suspended') {
        const paused = await pauseAllAdsForAdvertiser(serviceSupabase, id);
        pausedAdsCount = paused.pausedCount;
        pausedAdIds = paused.pausedAdIds;
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'advertiser_review',
        targetLabel: existing.brand_name,
        details: {
          advertiser_id: id,
          previous_review_status: existing.review_status,
          review_status,
          review_notes,
          paused_ads_count: pausedAdsCount,
          paused_ad_ids: pausedAdIds,
        },
        req,
      });

      return jsonResponse({
        advertiser: updated,
        paused_ads_count: pausedAdsCount,
        paused_ad_ids: pausedAdIds,
      });
    }

    if (action === 'pause_advertiser_ads') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const id = assertUuid(body.advertiser_id ?? body.id, 'advertiser_id');

      const { data: existing, error: findErr } = await serviceSupabase
        .from('advertisers')
        .select('id, brand_name')
        .eq('id', id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('广告商不存在', 404);
      }

      const { pausedCount, pausedAdIds } = await pauseAllAdsForAdvertiser(serviceSupabase, id);

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'advertiser_pause_all_ads',
        targetLabel: existing.brand_name,
        details: {
          advertiser_id: id,
          paused_ads_count: pausedCount,
          paused_ad_ids: pausedAdIds,
        },
        req,
      });

      return jsonResponse({
        advertiser_id: id,
        paused_ads_count: pausedCount,
        paused_ad_ids: pausedAdIds,
      });
    }

    // ------------------------------------------------------------------------
    // 2. Advertiser Settlements (advertiser_settlements)
    // ------------------------------------------------------------------------
    if (action === 'list_settlements') {
      const { serviceSupabase } = await requireAdminPermission(req, 'ads.read');
      const advertiserId = validateOptionalUuid(body.advertiser_id, 'advertiser_id');
      const statusFilter = asOptionalTrimmedString(body.status, 32);
      const search = (asOptionalTrimmedString(body.search, 120) ?? '').toLowerCase();

      let query = serviceSupabase
        .from('advertiser_settlements')
        .select('*, advertisers(id, brand_name, company_name, currency)')
        .order('created_at', { ascending: false });

      if (advertiserId) {
        query = query.eq('advertiser_id', advertiserId);
      }
      if (statusFilter && statusFilter !== 'all') {
        if (!SETTLEMENT_STATUSES.has(statusFilter)) {
          throw new HttpError('无效的结算状态筛选', 400);
        }
        query = query.eq('status', statusFilter);
      }

      const { data, error } = await query;
      if (error) {
        throw new HttpError(`加载结算单失败: ${error.message}`, 500);
      }

      let settlements = (data ?? []).map((row: Record<string, unknown>) => {
        const adv = row.advertisers as
          | { id?: string; brand_name?: string; company_name?: string; currency?: string }
          | null
          | undefined;
        return {
          ...row,
          advertiser_brand: adv?.brand_name ?? null,
          advertiser_company: adv?.company_name ?? null,
        };
      });

      if (search) {
        settlements = settlements.filter((item) => {
          const hay = [
            item.billing_period,
            item.invoice_no,
            item.notes,
            item.advertiser_brand,
            item.advertiser_company,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(search);
        });
      }

      return jsonResponse({ settlements });
    }

    if (action === 'generate_settlement') {
      const { user, serviceSupabase } = await requireSettlementWritePermission(req);
      const advertiser_id = assertUuid(body.advertiser_id, 'advertiser_id');
      const billing_period = asRequiredTrimmedString(body.billing_period, '结算周期', 64);
      const billing_model = asRequiredTrimmedString(body.billing_model ?? 'fixed', '计费模式', 16);
      if (!SETTLEMENT_MODELS.has(billing_model)) {
        throw new HttpError('计费模式仅支持 fixed / cpm / cpc', 400);
      }

      const now = new Date();
      const defaultStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const startIso = parseRangeBoundary(body.start_date, 'start', defaultStart);
      const endIso = parseRangeBoundary(body.end_date, 'end', now);
      if (new Date(endIso).getTime() < new Date(startIso).getTime()) {
        throw new HttpError('统计结束时间不能早于开始时间', 400);
      }

      const { data: advertiser, error: advErr } = await serviceSupabase
        .from('advertisers')
        .select('id, brand_name, company_name, currency')
        .eq('id', advertiser_id)
        .maybeSingle();

      if (advErr || !advertiser) {
        throw new HttpError('广告商不存在', 404);
      }

      const { data: advertiserAds, error: adsErr } = await serviceSupabase
        .from('advertisements')
        .select('id')
        .eq('advertiser_id', advertiser_id);

      if (adsErr) {
        throw new HttpError(`查询广告商创意失败: ${adsErr.message}`, 500);
      }

      const adIds = (advertiserAds ?? []).map((row: { id: string }) => row.id);
      let impressionsBilled = 0;
      let clicksBilled = 0;

      if (adIds.length > 0) {
        const [impRes, clkRes] = await Promise.all([
          serviceSupabase
            .from('ad_impressions')
            .select('id', { count: 'exact', head: true })
            .in('ad_id', adIds)
            .gte('timestamp', startIso)
            .lte('timestamp', endIso),
          serviceSupabase
            .from('ad_clicks')
            .select('id', { count: 'exact', head: true })
            .in('ad_id', adIds)
            .gte('timestamp', startIso)
            .lte('timestamp', endIso),
        ]);

        if (impRes.error) {
          throw new HttpError(`汇总曝光数失败: ${impRes.error.message}`, 500);
        }
        if (clkRes.error) {
          throw new HttpError(`汇总点击数失败: ${clkRes.error.message}`, 500);
        }
        impressionsBilled = impRes.count ?? 0;
        clicksBilled = clkRes.count ?? 0;
      }

      let amount_cents = 0;
      if (billing_model === 'fixed') {
        amount_cents = parseNonNegativeInt(
          body.fixed_amount_cents ?? body.amount_cents,
          '固定结算金额（分）',
          0,
        );
      } else if (billing_model === 'cpm') {
        const unitPriceCents = parseNonNegativeInt(body.unit_price_cents, 'CPM 单价（分/千次曝光）', 0);
        amount_cents = Math.round((impressionsBilled / 1000) * unitPriceCents);
      } else {
        const unitPriceCents = parseNonNegativeInt(body.unit_price_cents, 'CPC 单价（分/次点击）', 0);
        amount_cents = Math.round(clicksBilled * unitPriceCents);
      }

      const currency = (
        asOptionalTrimmedString(body.currency, 3) ??
        advertiser.currency ??
        'CNY'
      ).toUpperCase();
      if (!CURRENCY_RE.test(currency)) {
        throw new HttpError('币种必须为 3 位大写字母', 400);
      }

      const notes = asOptionalTrimmedString(body.notes, 1000);

      const { data: created, error: createErr } = await serviceSupabase
        .from('advertiser_settlements')
        .insert({
          advertiser_id,
          billing_period,
          billing_model,
          impressions_billed: impressionsBilled,
          clicks_billed: clicksBilled,
          amount_cents,
          currency,
          status: 'draft',
          operator_id: user.id,
          notes,
        })
        .select('*')
        .single();

      if (createErr || !created) {
        throw new HttpError(`生成结算单失败: ${createErr?.message ?? 'unknown'}`, 500);
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'settlement_generate',
        targetLabel: advertiser.brand_name,
        details: {
          settlement_id: created.id,
          advertiser_id,
          billing_period,
          billing_model,
          start_date: startIso,
          end_date: endIso,
          impressions_billed: impressionsBilled,
          clicks_billed: clicksBilled,
          amount_cents,
          currency,
        },
        req,
      });

      return jsonResponse({ settlement: created }, 201);
    }

    if (action === 'update_settlement') {
      const { user, serviceSupabase } = await requireSettlementWritePermission(req);
      const id = assertUuid(body.id, 'settlement_id');

      const { data: existing, error: findErr } = await serviceSupabase
        .from('advertiser_settlements')
        .select('*, advertisers(id, brand_name, spent_cents)')
        .eq('id', id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('结算单不存在', 404);
      }

      const nextStatus =
        body.status !== undefined
          ? asRequiredTrimmedString(body.status, '结算状态', 16)
          : existing.status;
      if (!SETTLEMENT_STATUSES.has(nextStatus)) {
        throw new HttpError('结算状态仅支持 draft / invoiced / paid / void', 400);
      }

      const invoice_no =
        body.invoice_no !== undefined
          ? asOptionalTrimmedString(body.invoice_no, 120)
          : existing.invoice_no;
      const notes =
        body.notes !== undefined ? asOptionalTrimmedString(body.notes, 1000) : existing.notes;

      let amount_cents = existing.amount_cents;
      if (body.amount_cents !== undefined && body.amount_cents !== existing.amount_cents) {
        if (existing.status !== 'draft') {
          throw new HttpError('仅草稿状态的结算单允许修改金额', 400);
        }
        amount_cents = parseNonNegativeInt(body.amount_cents, '结算金额（分）', existing.amount_cents);
      }

      let paid_at = existing.paid_at;
      if (body.paid_at !== undefined) {
        paid_at = normalizeNullableIsoTimestamp(body.paid_at, '打款时间');
      }
      if (nextStatus === 'paid' && !paid_at) {
        paid_at = new Date().toISOString();
      }
      if (nextStatus !== 'paid' && body.paid_at === undefined) {
        paid_at = nextStatus === 'void' ? existing.paid_at : null;
      }

      const { data: updated, error: updErr } = await serviceSupabase
        .from('advertiser_settlements')
        .update({
          status: nextStatus,
          invoice_no,
          paid_at,
          amount_cents,
          notes,
          operator_id: user.id,
        })
        .eq('id', id)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new HttpError(`更新结算单失败: ${updErr?.message ?? 'unknown'}`, 500);
      }

      // Sync advertiser spent_cents when transitioning into or out of 'paid'
      const adv = existing.advertisers as { id?: string; brand_name?: string; spent_cents?: number } | null;
      if (adv?.id) {
        const currentSpent = Number(adv.spent_cents ?? 0);
        if (existing.status !== 'paid' && nextStatus === 'paid') {
          await serviceSupabase
            .from('advertisers')
            .update({ spent_cents: currentSpent + amount_cents })
            .eq('id', adv.id);
        } else if (existing.status === 'paid' && nextStatus === 'void') {
          await serviceSupabase
            .from('advertisers')
            .update({ spent_cents: Math.max(0, currentSpent - existing.amount_cents) })
            .eq('id', adv.id);
        }
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'settlement_update',
        targetLabel: adv?.brand_name ?? existing.advertiser_id,
        details: {
          settlement_id: id,
          previous_status: existing.status,
          status: nextStatus,
          invoice_no,
          paid_at,
          amount_cents,
        },
        req,
      });

      return jsonResponse({ settlement: updated });
    }

    // ------------------------------------------------------------------------
    // 3. Ad Slots (ad_slots) — strictly 4 non-core placements, NO popup
    // ------------------------------------------------------------------------
    if (action === 'list_slots') {
      const { serviceSupabase } = await requireAdminPermission(req, 'ads.read');
      const [slotsRes, adsRes] = await Promise.all([
        serviceSupabase.from('ad_slots').select('*'),
        serviceSupabase.from('advertisements').select('slot_code, is_active'),
      ]);

      if (slotsRes.error) {
        throw new HttpError(`加载广告位配置失败: ${slotsRes.error.message}`, 500);
      }

      const countMap = new Map<string, { total: number; active: number }>();
      for (const row of (adsRes.data ?? []) as Array<{ slot_code: string; is_active: boolean }>) {
        const entry = countMap.get(row.slot_code) ?? { total: 0, active: 0 };
        entry.total += 1;
        if (row.is_active) entry.active += 1;
        countMap.set(row.slot_code, entry);
      }

      const orderMap = new Map<string, number>(ALLOWED_SLOTS.map((code, idx) => [code, idx]));
      const slots = (slotsRes.data ?? [])
        .filter((s: { code: string }) => ALLOWED_SLOT_SET.has(s.code))
        .sort((a: { code: string }, b: { code: string }) => (orderMap.get(a.code) ?? 99) - (orderMap.get(b.code) ?? 99))
        .map((s: Record<string, unknown>) => {
          const counts = countMap.get(String(s.code)) ?? { total: 0, active: 0 };
          return {
            ...s,
            total_ads_count: counts.total,
            active_ads_count: counts.active,
          };
        });

      return jsonResponse({ slots });
    }

    if (action === 'create_slot') {
      await requireAdminPermission(req, 'ads.manage');
      throw new HttpError('系统仅开放 4 个预置非核心响应式广告位，禁止创建额外广告位或 popup 弹窗', 400);
    }

    if (action === 'update_slot') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const code = validateAllowedSlotCode(body.code);

      const { data: existing, error: findErr } = await serviceSupabase
        .from('ad_slots')
        .select('*')
        .eq('code', code)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('广告位不存在', 404);
      }

      const rawEnabled = body.is_active !== undefined ? body.is_active : body.is_enabled;
      const is_active =
        rawEnabled !== undefined ? Boolean(rawEnabled) : existing.is_active;

      const rawMaxAds =
        body.max_ads_per_view !== undefined ? body.max_ads_per_view : body.max_ads;
      let max_ads_per_view = existing.max_ads_per_view;
      if (rawMaxAds !== undefined) {
        const parsed = typeof rawMaxAds === 'number' ? rawMaxAds : Number(rawMaxAds);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3) {
          throw new HttpError('单屏展示上限 max_ads_per_view 必须是 1 到 3 之间的整数', 400);
        }
        max_ads_per_view = parsed;
      }

      const rotation_mode =
        body.rotation_mode !== undefined
          ? normalizeRotationMode(body.rotation_mode)
          : existing.rotation_mode;

      const name =
        body.name !== undefined
          ? asRequiredTrimmedString(body.name, '广告位名称', 120)
          : existing.name;
      const description =
        body.description !== undefined
          ? asOptionalTrimmedString(body.description, 500)
          : existing.description;

      const recommended_width =
        body.recommended_width !== undefined
          ? parseNonNegativeInt(body.recommended_width, '推荐宽度', existing.recommended_width)
          : existing.recommended_width;
      const recommended_height =
        body.recommended_height !== undefined
          ? parseNonNegativeInt(body.recommended_height, '推荐高度', existing.recommended_height)
          : existing.recommended_height;
      if (recommended_width <= 0 || recommended_height <= 0) {
        throw new HttpError('推荐宽高必须大于 0', 400);
      }

      const { data: updated, error: updErr } = await serviceSupabase
        .from('ad_slots')
        .update({
          name,
          description,
          is_active,
          rotation_mode,
          max_ads_per_view,
          recommended_width,
          recommended_height,
        })
        .eq('code', code)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new HttpError(`更新广告位配置失败: ${updErr?.message ?? 'unknown'}`, 500);
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'slot_update',
        targetLabel: code,
        details: {
          slot_code: code,
          is_active,
          rotation_mode,
          max_ads_per_view,
          description,
        },
        req,
      });

      return jsonResponse({ slot: updated });
    }

    // ------------------------------------------------------------------------
    // 4. Ad Creatives (advertisements)
    // ------------------------------------------------------------------------
    if (action === 'list_ads') {
      const { serviceSupabase } = await requireAdminPermission(req, 'ads.read');
      const slotFilter = asOptionalTrimmedString(body.slot_code, 64);
      const advertiserFilter = validateOptionalUuid(body.advertiser_id, 'advertiser_id');
      const reviewFilter = asOptionalTrimmedString(body.review_status, 32);
      const search = (asOptionalTrimmedString(body.search, 120) ?? '').toLowerCase();

      let query = serviceSupabase
        .from('advertisements')
        .select('*, advertisers(id, brand_name, company_name, review_status, status), ad_slots(code, name, is_active)')
        .order('created_at', { ascending: false });

      if (slotFilter && slotFilter !== 'all') {
        validateAllowedSlotCode(slotFilter);
        query = query.eq('slot_code', slotFilter);
      }
      if (advertiserFilter) {
        query = query.eq('advertiser_id', advertiserFilter);
      }
      if (reviewFilter && reviewFilter !== 'all') {
        if (!AD_REVIEW_STATUSES.has(reviewFilter)) {
          throw new HttpError('无效的创意审核状态筛选', 400);
        }
        query = query.eq('review_status', reviewFilter);
      }
      if (typeof body.is_active === 'boolean') {
        query = query.eq('is_active', body.is_active);
      }

      const { data, error } = await query;
      if (error) {
        throw new HttpError(`加载广告创意失败: ${error.message}`, 500);
      }

      let ads = (data ?? []).map((row: Record<string, unknown>) => {
        const adv = row.advertisers as
          | { id?: string; brand_name?: string; company_name?: string; review_status?: string; status?: string }
          | null
          | undefined;
        const slot = row.ad_slots as
          | { code?: string; name?: string; is_active?: boolean }
          | null
          | undefined;
        return {
          ...row,
          advertiser_brand: adv?.brand_name ?? null,
          advertiser_company: adv?.company_name ?? null,
          advertiser_review_status: adv?.review_status ?? null,
          slot_name: slot?.name ?? row.slot_code,
          slot_is_active: slot?.is_active ?? true,
        };
      });

      if (search) {
        ads = ads.filter((ad) => {
          const hay = [
            ad.title,
            ad.content,
            ad.slot_code,
            ad.slot_name,
            ad.advertiser_brand,
            ad.advertiser_company,
            ad.target_url,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(search);
        });
      }

      return jsonResponse({ ads });
    }

    if (action === 'create_ad') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const title = asRequiredTrimmedString(body.title, '广告标题', 200);
      const content = asRequiredTrimmedString(body.content, '广告文案', 2000);
      const slot_code = validateAllowedSlotCode(body.slot_code ?? body.position);
      const target_url = validateHttpsUrl(body.target_url, '点击跳转链接');
      const image_url = validateHttpsUrl(body.image_url, '广告图片链接');
      const start_date = normalizeNullableIsoTimestamp(body.start_date, '开始时间');
      const end_date = normalizeNullableIsoTimestamp(body.end_date, '结束时间');
      if (start_date && end_date && new Date(end_date).getTime() < new Date(start_date).getTime()) {
        throw new HttpError('结束时间不能早于开始时间', 400);
      }

      const weight = parseWeight(body.weight, 100);
      const priority =
        body.priority === undefined || body.priority === null || body.priority === ''
          ? 0
          : Math.trunc(Number(body.priority));
      if (!Number.isFinite(priority)) {
        throw new HttpError('优先级必须是整数', 400);
      }
      const budget = parseOptionalNonNegativeNumber(body.budget, '广告预算');
      const frequency_cap =
        body.frequency_cap === undefined || body.frequency_cap === null || body.frequency_cap === ''
          ? null
          : parseNonNegativeInt(body.frequency_cap, '频次上限', 0);
      if (frequency_cap !== null && frequency_cap <= 0) {
        throw new HttpError('频次上限必须为正整数', 400);
      }

      const review_status = asOptionalTrimmedString(body.review_status, 32) ?? 'approved';
      if (!AD_REVIEW_STATUSES.has(review_status)) {
        throw new HttpError('创意审核状态仅支持 pending / approved / rejected', 400);
      }

      const advertiser_id = validateOptionalUuid(body.advertiser_id, 'advertiser_id');
      let is_active = body.is_active !== undefined ? Boolean(body.is_active) : true;

      if (advertiser_id) {
        const { data: adv, error: advErr } = await serviceSupabase
          .from('advertisers')
          .select('id, review_status, status')
          .eq('id', advertiser_id)
          .maybeSingle();

        if (advErr || !adv) {
          throw new HttpError('关联的广告商不存在', 400);
        }
        if (is_active && (adv.review_status === 'rejected' || adv.review_status === 'suspended')) {
          is_active = false;
        }
      }

      const region = asOptionalTrimmedString(body.region, 64);
      const language = asOptionalTrimmedString(body.language, 32);
      const ab_test_group = asOptionalTrimmedString(body.ab_test_group, 32);

      const { data: created, error } = await serviceSupabase
        .from('advertisements')
        .insert({
          title,
          content,
          slot_code,
          position: slot_code,
          advertiser_id,
          image_url,
          target_url,
          weight,
          priority,
          review_status,
          is_active,
          start_date,
          end_date,
          budget,
          frequency_cap,
          region,
          language,
          ab_test_group,
        })
        .select('*')
        .single();

      if (error || !created) {
        throw new HttpError(`创建广告创意失败: ${error?.message ?? 'unknown'}`, 500);
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'ad_create',
        adId: created.id,
        targetLabel: title,
        details: {
          slot_code,
          advertiser_id,
          weight,
          review_status,
          is_active,
        },
        req,
      });

      return jsonResponse({ ad: created }, 201);
    }

    if (action === 'update_ad') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const id = assertUuid(body.id, 'ad_id');

      const { data: existing, error: findErr } = await serviceSupabase
        .from('advertisements')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('广告创意不存在', 404);
      }

      const title =
        body.title !== undefined ? asRequiredTrimmedString(body.title, '广告标题', 200) : existing.title;
      const content =
        body.content !== undefined
          ? asRequiredTrimmedString(body.content, '广告文案', 2000)
          : existing.content;
      const slot_code =
        body.slot_code !== undefined || body.position !== undefined
          ? validateAllowedSlotCode(body.slot_code ?? body.position)
          : validateAllowedSlotCode(existing.slot_code);
      const target_url =
        body.target_url !== undefined
          ? validateHttpsUrl(body.target_url, '点击跳转链接')
          : existing.target_url;
      const image_url =
        body.image_url !== undefined
          ? validateHttpsUrl(body.image_url, '广告图片链接')
          : existing.image_url;
      const start_date =
        body.start_date !== undefined
          ? normalizeNullableIsoTimestamp(body.start_date, '开始时间')
          : existing.start_date;
      const end_date =
        body.end_date !== undefined
          ? normalizeNullableIsoTimestamp(body.end_date, '结束时间')
          : existing.end_date;
      if (start_date && end_date && new Date(end_date).getTime() < new Date(start_date).getTime()) {
        throw new HttpError('结束时间不能早于开始时间', 400);
      }

      const weight = body.weight !== undefined ? parseWeight(body.weight, existing.weight) : existing.weight;
      const priority =
        body.priority !== undefined
          ? body.priority === null || body.priority === ''
            ? 0
            : Math.trunc(Number(body.priority))
          : existing.priority;
      if (priority !== null && !Number.isFinite(priority)) {
        throw new HttpError('优先级必须是整数', 400);
      }

      const budget =
        body.budget !== undefined ? parseOptionalNonNegativeNumber(body.budget, '广告预算') : existing.budget;
      let frequency_cap = existing.frequency_cap;
      if (body.frequency_cap !== undefined) {
        if (body.frequency_cap === null || body.frequency_cap === '') {
          frequency_cap = null;
        } else {
          frequency_cap = parseNonNegativeInt(body.frequency_cap, '频次上限', 0);
          if (frequency_cap <= 0) {
            throw new HttpError('频次上限必须为正整数', 400);
          }
        }
      }

      const review_status =
        body.review_status !== undefined
          ? asRequiredTrimmedString(body.review_status, '审核状态', 32)
          : existing.review_status;
      if (!AD_REVIEW_STATUSES.has(review_status)) {
        throw new HttpError('创意审核状态仅支持 pending / approved / rejected', 400);
      }

      const advertiser_id =
        body.advertiser_id !== undefined
          ? validateOptionalUuid(body.advertiser_id, 'advertiser_id')
          : existing.advertiser_id;
      const is_active = body.is_active !== undefined ? Boolean(body.is_active) : existing.is_active;

      if (advertiser_id) {
        const { data: adv, error: advErr } = await serviceSupabase
          .from('advertisers')
          .select('id, review_status, status')
          .eq('id', advertiser_id)
          .maybeSingle();

        if (advErr || !adv) {
          throw new HttpError('关联的广告商不存在', 400);
        }
        if (is_active && (adv.review_status === 'rejected' || adv.review_status === 'suspended')) {
          throw new HttpError('关联广告商已被驳回或停用，无法开启广告投放', 400);
        }
      }

      const { data: updated, error: updErr } = await serviceSupabase
        .from('advertisements')
        .update({
          title,
          content,
          slot_code,
          position: slot_code,
          advertiser_id,
          image_url,
          target_url,
          weight,
          priority,
          review_status,
          is_active,
          start_date,
          end_date,
          budget,
          frequency_cap,
          region: body.region !== undefined ? asOptionalTrimmedString(body.region, 64) : existing.region,
          language:
            body.language !== undefined ? asOptionalTrimmedString(body.language, 32) : existing.language,
          ab_test_group:
            body.ab_test_group !== undefined
              ? asOptionalTrimmedString(body.ab_test_group, 32)
              : existing.ab_test_group,
        })
        .eq('id', id)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new HttpError(`更新广告创意失败: ${updErr?.message ?? 'unknown'}`, 500);
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'ad_update',
        adId: id,
        targetLabel: title,
        details: {
          slot_code,
          advertiser_id,
          weight,
          review_status,
          is_active,
        },
        req,
      });

      return jsonResponse({ ad: updated });
    }

    if (action === 'toggle_ad') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const id = assertUuid(body.id, 'ad_id');
      if (typeof body.is_active !== 'boolean') {
        throw new HttpError('is_active 必须为布尔值', 400);
      }

      const { data: existing, error: findErr } = await serviceSupabase
        .from('advertisements')
        .select('id, title, is_active, advertiser_id, slot_code')
        .eq('id', id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('广告创意不存在', 404);
      }

      if (body.is_active && existing.advertiser_id) {
        const { data: adv } = await serviceSupabase
          .from('advertisers')
          .select('review_status, status')
          .eq('id', existing.advertiser_id)
          .maybeSingle();
        if (adv && (adv.review_status === 'rejected' || adv.review_status === 'suspended')) {
          throw new HttpError('该广告关联的广告商已被驳回或停用，无法开启投放', 400);
        }
      }

      const { data: updated, error: updErr } = await serviceSupabase
        .from('advertisements')
        .update({ is_active: body.is_active })
        .eq('id', id)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new HttpError(`切换广告状态失败: ${updErr?.message ?? 'unknown'}`, 500);
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: body.is_active ? 'ad_enable' : 'ad_disable',
        adId: id,
        targetLabel: existing.title,
        details: {
          previous_is_active: existing.is_active,
          is_active: body.is_active,
          slot_code: existing.slot_code,
        },
        req,
      });

      return jsonResponse({ ad: updated });
    }

    if (action === 'delete_ad') {
      const { user, serviceSupabase } = await requireAdminPermission(req, 'ads.manage');
      const id = assertUuid(body.id, 'ad_id');

      const { data: existing, error: findErr } = await serviceSupabase
        .from('advertisements')
        .select('id, title, slot_code, advertiser_id, image_url')
        .eq('id', id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new HttpError('广告创意不存在', 404);
      }

      const { error: delErr } = await serviceSupabase
        .from('advertisements')
        .delete()
        .eq('id', id);

      if (delErr) {
        throw new HttpError(`删除广告创意失败: ${delErr.message}`, 500);
      }

      await writeDualAdAuditLog(serviceSupabase, {
        adminUserId: user.id,
        action: 'ad_delete',
        adId: id,
        targetLabel: existing.title,
        details: {
          title: existing.title,
          slot_code: existing.slot_code,
          advertiser_id: existing.advertiser_id,
        },
        req,
      });

      return jsonResponse({ deleted_id: id, image_url: existing.image_url });
    }

    // ------------------------------------------------------------------------
    // 5. Ad Analytics (analytics)
    // ------------------------------------------------------------------------
    if (action === 'get_analytics') {
      const { serviceSupabase } = await requireAdminPermission(req, 'ads.read');
      const scope = asOptionalTrimmedString(body.scope, 32) ?? 'all';
      if (!['all', 'advertiser', 'slot', 'ad'].includes(scope)) {
        throw new HttpError('统计维度仅支持 all / advertiser / slot / ad', 400);
      }

      const now = new Date();
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const startIso = parseRangeBoundary(body.start_date, 'start', sevenDaysAgo);
      const endIso = parseRangeBoundary(body.end_date, 'end', now);
      if (new Date(endIso).getTime() < new Date(startIso).getTime()) {
        throw new HttpError('结束日期不能早于开始日期', 400);
      }

      let adsQuery = serviceSupabase
        .from('advertisements')
        .select('id, title, slot_code, advertiser_id, is_active, impressions, clicks, advertisers(brand_name)');

      if (scope === 'advertiser') {
        const advertiserId = assertUuid(body.advertiser_id, 'advertiser_id');
        adsQuery = adsQuery.eq('advertiser_id', advertiserId);
      } else if (scope === 'slot') {
        const slotCode = validateAllowedSlotCode(body.slot_code);
        adsQuery = adsQuery.eq('slot_code', slotCode);
      } else if (scope === 'ad') {
        const adId = assertUuid(body.ad_id, 'ad_id');
        adsQuery = adsQuery.eq('id', adId);
      }

      const { data: matchedAds, error: adsErr } = await adsQuery;
      if (adsErr) {
        throw new HttpError(`加载广告维度数据失败: ${adsErr.message}`, 500);
      }

      const adsList = (matchedAds ?? []) as Array<{
        id: string;
        title: string;
        slot_code: string;
        advertiser_id: string | null;
        is_active: boolean;
        impressions: number;
        clicks: number;
        advertisers?: { brand_name?: string } | null;
      }>;

      const adIds = adsList.map((a) => a.id);
      const adMap = new Map(adsList.map((a) => [a.id, a]));

      const [impressions, clicks] = await Promise.all([
        fetchEventsInRange(serviceSupabase, 'ad_impressions', adIds, startIso, endIso),
        fetchEventsInRange(serviceSupabase, 'ad_clicks', adIds, startIso, endIso),
      ]);

      const dailyMap = new Map<string, { impressions: number; clicks: number }>();
      const deviceMap = new Map<string, { impressions: number; clicks: number }>();
      const regionMap = new Map<string, { impressions: number; clicks: number }>();
      const slotMap = new Map<string, { impressions: number; clicks: number }>();
      const adStatsMap = new Map<string, { impressions: number; clicks: number }>();

      const bump = (
        map: Map<string, { impressions: number; clicks: number }>,
        key: string,
        field: 'impressions' | 'clicks',
      ) => {
        const cur = map.get(key) ?? { impressions: 0, clicks: 0 };
        cur[field] += 1;
        map.set(key, cur);
      };

      for (const imp of impressions) {
        const day = imp.timestamp ? imp.timestamp.slice(0, 10) : 'unknown';
        const device = imp.device_type?.trim() || 'unknown';
        const region = imp.region?.trim() || 'unknown';
        const adObj = imp.ad_id ? adMap.get(imp.ad_id) : undefined;
        const slot = imp.slot_code || adObj?.slot_code || 'unknown';

        bump(dailyMap, day, 'impressions');
        bump(deviceMap, device, 'impressions');
        bump(regionMap, region, 'impressions');
        bump(slotMap, slot, 'impressions');
        if (imp.ad_id) bump(adStatsMap, imp.ad_id, 'impressions');
      }

      for (const clk of clicks) {
        const day = clk.timestamp ? clk.timestamp.slice(0, 10) : 'unknown';
        const device = clk.device_type?.trim() || 'unknown';
        const region = clk.region?.trim() || 'unknown';
        const adObj = clk.ad_id ? adMap.get(clk.ad_id) : undefined;
        const slot = clk.slot_code || adObj?.slot_code || 'unknown';

        bump(dailyMap, day, 'clicks');
        bump(deviceMap, device, 'clicks');
        bump(regionMap, region, 'clicks');
        bump(slotMap, slot, 'clicks');
        if (clk.ad_id) bump(adStatsMap, clk.ad_id, 'clicks');
      }

      const calcCtr = (impCount: number, clkCount: number) =>
        impCount > 0 ? Math.round((clkCount / impCount) * 10000) / 100 : 0;

      const timeSeries = Array.from(dailyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, val]) => ({
          date,
          impressions: val.impressions,
          clicks: val.clicks,
          ctr: calcCtr(val.impressions, val.clicks),
        }));

      const deviceBreakdown = Array.from(deviceMap.entries())
        .sort(([, a], [, b]) => b.impressions - a.impressions)
        .map(([name, val]) => ({
          name,
          impressions: val.impressions,
          clicks: val.clicks,
          ctr: calcCtr(val.impressions, val.clicks),
        }));

      const regionBreakdown = Array.from(regionMap.entries())
        .sort(([, a], [, b]) => b.impressions - a.impressions)
        .slice(0, 10)
        .map(([name, val]) => ({
          name,
          impressions: val.impressions,
          clicks: val.clicks,
          ctr: calcCtr(val.impressions, val.clicks),
        }));

      const slotBreakdown = ALLOWED_SLOTS.map((code) => {
        const val = slotMap.get(code) ?? { impressions: 0, clicks: 0 };
        return {
          slot_code: code,
          impressions: val.impressions,
          clicks: val.clicks,
          ctr: calcCtr(val.impressions, val.clicks),
        };
      });

      const adBreakdown = adsList
        .map((ad) => {
          const val = adStatsMap.get(ad.id) ?? { impressions: 0, clicks: 0 };
          return {
            ad_id: ad.id,
            title: ad.title,
            slot_code: ad.slot_code,
            advertiser_name: ad.advertisers?.brand_name ?? null,
            impressions: val.impressions,
            clicks: val.clicks,
            ctr: calcCtr(val.impressions, val.clicks),
          };
        })
        .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
        .slice(0, 20);

      const totalImpressions = impressions.length;
      const totalClicks = clicks.length;
      const lifetimeImpressions = adsList.reduce((acc, a) => acc + (a.impressions || 0), 0);
      const lifetimeClicks = adsList.reduce((acc, a) => acc + (a.clicks || 0), 0);

      return jsonResponse({
        scope,
        start_date: startIso,
        end_date: endIso,
        summary: {
          totalImpressions,
          totalClicks,
          ctr: calcCtr(totalImpressions, totalClicks),
          totalAdsCount: adsList.length,
          activeAdsCount: adsList.filter((a) => a.is_active).length,
          lifetimeImpressions,
          lifetimeClicks,
        },
        timeSeries,
        deviceBreakdown,
        regionBreakdown,
        slotBreakdown,
        adBreakdown,
      });
    }

    // ------------------------------------------------------------------------
    // 6. Operation Logs (ad_management_logs)
    // ------------------------------------------------------------------------
    if (action === 'list_logs') {
      const { serviceSupabase } = await requireAdminPermission(req, 'ads.read');
      const actionFilter = asOptionalTrimmedString(body.action_filter ?? body.log_action, 64);
      const search = (asOptionalTrimmedString(body.search, 120) ?? '').toLowerCase();
      const limit = Math.min(Math.max(parseNonNegativeInt(body.limit, 'limit', 100), 1), 200);

      let query = serviceSupabase
        .from('ad_management_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(limit);

      if (actionFilter && actionFilter !== 'all') {
        query = query.eq('action', actionFilter);
      }

      const { data: logsData, error } = await query;
      if (error) {
        throw new HttpError(`加载广告操作日志失败: ${error.message}`, 500);
      }

      const logs = (logsData ?? []) as Array<{
        id: string;
        admin_id: string | null;
        action: string | null;
        ad_id: string | null;
        details: Record<string, unknown> | null;
        timestamp: string | null;
      }>;

      const adminIds = Array.from(
        new Set(logs.map((l) => l.admin_id).filter((id): id is string => Boolean(id))),
      );
      const adIds = Array.from(
        new Set(logs.map((l) => l.ad_id).filter((id): id is string => Boolean(id))),
      );

      const [profilesRes, adsRes] = await Promise.all([
        adminIds.length > 0
          ? serviceSupabase.from('user_profiles').select('id, username').in('id', adminIds)
          : Promise.resolve({ data: [] }),
        adIds.length > 0
          ? serviceSupabase.from('advertisements').select('id, title').in('id', adIds)
          : Promise.resolve({ data: [] }),
      ]);

      const adminMap = new Map<string, string>(
        ((profilesRes.data ?? []) as Array<{ id: string; username: string | null }>).map((p) => [
          p.id,
          p.username ?? p.id.slice(0, 8),
        ]),
      );
      const adTitleMap = new Map<string, string>(
        ((adsRes.data ?? []) as Array<{ id: string; title: string }>).map((a) => [a.id, a.title]),
      );

      let enriched = logs.map((log) => ({
        ...log,
        admin_username: log.admin_id ? adminMap.get(log.admin_id) ?? log.admin_id.slice(0, 8) : null,
        ad_title: log.ad_id ? adTitleMap.get(log.ad_id) ?? null : null,
      }));

      if (search) {
        enriched = enriched.filter((item) => {
          const hay = [
            item.action,
            item.admin_username,
            item.ad_title,
            item.ad_id,
            item.details ? JSON.stringify(item.details) : '',
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(search);
        });
      }

      return jsonResponse({ logs: enriched });
    }

    throw new HttpError(`不支持的操作: ${action}`, 400);
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    console.error('[admin-ads] unexpected error:', error);
    const msg = error instanceof Error ? error.message : String(error);
    return jsonResponse({ error: msg }, 500);
  }
});
