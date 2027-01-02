export const ALLOWED_AD_SLOTS = [
  'lobby_bottom',
  'leaderboard_sidebar',
  'post_match_card',
  'profile_banner',
] as const;

export type AdSlotCode = (typeof ALLOWED_AD_SLOTS)[number];

export interface AdSlotMetadata {
  code: AdSlotCode;
  label: string;
  page: string;
  defaultSize: string;
  description: string;
}

export const AD_SLOT_META: Record<AdSlotCode, AdSlotMetadata> = {
  lobby_bottom: {
    code: 'lobby_bottom',
    label: '大厅底部通栏',
    page: '赛事大厅',
    defaultSize: '728 × 90',
    description: '位于赛事大厅底部的响应式赞助横幅，不遮挡赛事入口与对局区域。',
  },
  leaderboard_sidebar: {
    code: 'leaderboard_sidebar',
    label: '排行榜侧边/底部赞助位',
    page: '排行榜',
    defaultSize: '300 × 250',
    description: '位于排行榜非核心区域的赞助展示位，桌面端侧栏、移动端折叠为底部卡片。',
  },
  post_match_card: {
    code: 'post_match_card',
    label: '赛后结算推荐卡片',
    page: '赛后结算',
    defaultSize: '468 × 90',
    description: '对局结束后的轻量赞助条，置于结算按钮下方，不打断再赛与回放操作。',
  },
  profile_banner: {
    code: 'profile_banner',
    label: '个人中心底部横幅',
    page: '个人中心',
    defaultSize: '728 × 90',
    description: '个人战绩与回放页底部的轻量展示位，仅对免费用户展示。',
  },
};

export function isAllowedAdSlot(code: string | null | undefined): code is AdSlotCode {
  if (!code) return false;
  return (ALLOWED_AD_SLOTS as readonly string[]).includes(code);
}

export function getAdSlotLabel(code: string | null | undefined): string {
  if (isAllowedAdSlot(code)) {
    return AD_SLOT_META[code].label;
  }
  return code || '未知广告位';
}

export interface ValidationResult<T = string | null> {
  valid: boolean;
  value: T;
  error?: string;
}

export function validateHttpsUrl(
  raw: string | null | undefined,
  options?: { required?: boolean; fieldLabel?: string },
): ValidationResult<string | null> {
  const fieldLabel = options?.fieldLabel ?? '链接';
  const trimmed = (raw ?? '').trim();

  if (!trimmed) {
    if (options?.required) {
      return { valid: false, value: null, error: `${fieldLabel}不能为空` };
    }
    return { valid: true, value: null };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, value: null, error: `${fieldLabel}格式不正确，请输入合法的 https:// 链接` };
  }

  if (parsed.protocol !== 'https:' || !parsed.hostname) {
    return { valid: false, value: null, error: `${fieldLabel}仅允许使用 https:// 协议` };
  }

  if (trimmed.length > 2048) {
    return { valid: false, value: null, error: `${fieldLabel}长度不能超过 2048 个字符` };
  }

  return { valid: true, value: trimmed };
}

export function normalizeNullableDateInput(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  return trimmed;
}

export function validateDateRange(
  startRaw: string | null | undefined,
  endRaw: string | null | undefined,
): { valid: boolean; start: string | null; end: string | null; error?: string } {
  const start = normalizeNullableDateInput(startRaw);
  const end = normalizeNullableDateInput(endRaw);

  if (start) {
    const startDate = new Date(start);
    if (Number.isNaN(startDate.getTime())) {
      return { valid: false, start: null, end: null, error: '开始时间格式无效' };
    }
  }

  if (end) {
    const endDate = new Date(end);
    if (Number.isNaN(endDate.getTime())) {
      return { valid: false, start: null, end: null, error: '结束时间格式无效' };
    }
  }

  if (start && end && new Date(end).getTime() < new Date(start).getTime()) {
    return { valid: false, start, end, error: '结束时间不能早于开始时间' };
  }

  return { valid: true, start, end };
}

export function validateAdWeight(raw: string | number | null | undefined): ValidationResult<number> {
  if (raw === undefined || raw === null || raw === '') {
    return { valid: true, value: 100 };
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 1000) {
    return { valid: false, value: 100, error: '投放权重必须是 1 到 1000 之间的正整数' };
  }
  return { valid: true, value: num };
}

export function calculateCtr(impressions: number, clicks: number): number {
  if (!Number.isFinite(impressions) || impressions <= 0 || !Number.isFinite(clicks) || clicks <= 0) {
    return 0;
  }
  return Math.round((clicks / impressions) * 10000) / 100;
}

export function calculateSettlementAmountCents(
  billingModel: 'fixed' | 'cpm' | 'cpc',
  params: {
    impressions: number;
    clicks: number;
    unitPriceCents?: number;
    fixedAmountCents?: number;
  },
): number {
  if (billingModel === 'fixed') {
    return Math.max(0, Math.round(params.fixedAmountCents ?? 0));
  }
  if (billingModel === 'cpm') {
    const imp = Math.max(0, params.impressions);
    const unit = Math.max(0, params.unitPriceCents ?? 0);
    return Math.max(0, Math.round((imp / 1000) * unit));
  }
  const clk = Math.max(0, params.clicks);
  const unit = Math.max(0, params.unitPriceCents ?? 0);
  return Math.max(0, Math.round(clk * unit));
}

export function formatCurrencyCents(cents: number, currency = 'CNY'): string {
  const safeCents = Number.isFinite(cents) ? cents : 0;
  const amount = safeCents / 100;
  const symbolMap: Record<string, string> = {
    CNY: '¥',
    USD: '$',
    EUR: '€',
    GBP: '£',
    JPY: '¥',
  };
  const symbol = symbolMap[currency.toUpperCase()] ?? `${currency.toUpperCase()} `;
  return `${symbol}${amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function toDateTimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
