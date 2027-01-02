export type AppRole =
  | 'admin'
  | 'ops_admin'
  | 'ad_manager'
  | 'finance_viewer'
  | 'moderator'
  | 'user';

export type AdminPermission =
  | 'admin.access'
  | 'users.read'
  | 'users.manage'
  | 'roles.manage'
  | 'membership.grant'
  | 'billing.read'
  | 'billing.manage'
  | 'ads.read'
  | 'ads.manage'
  | 'ads.settlements'
  | 'audit.read';

export const ALL_APP_ROLES: readonly AppRole[] = [
  'admin',
  'ops_admin',
  'ad_manager',
  'finance_viewer',
  'moderator',
  'user',
] as const;

export const APP_ROLE_LABELS: Record<AppRole, string> = {
  admin: '超级管理员',
  ops_admin: '运营管理员',
  ad_manager: '广告运营',
  finance_viewer: '财务只读',
  moderator: '社区风控',
  user: '普通用户',
};

export const APP_ROLE_DESCRIPTIONS: Record<AppRole, string> = {
  admin: '拥有全站所有后台与角色管理权限',
  ops_admin: '用户管理、封禁解封、会员开通与账单管理（不可分配角色）',
  ad_manager: '广告主审核、广告位与素材投放、结算管理',
  finance_viewer: '仅查看用户、订单营收、订阅与审计日志，不可执行写操作',
  moderator: '查看用户与执行封禁、停用、解封等风控操作',
  user: '普通玩家账号，无管理后台访问权限',
};

export const BILLING_CHANNEL_LABELS: Record<string, string> = {
  stripe: 'Stripe 在线',
  manual_wechat: '微信转账',
  manual_alipay: '支付宝转账',
  manual_bank: '对公转账',
  comp: '官方赠予',
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: '待支付',
  paid: '已实收',
  refunded: '已退款',
  failed: '支付失败',
  void: '已作废',
};

export const SUBSCRIPTION_SOURCE_LABELS: Record<string, string> = {
  stripe: 'Stripe 订阅',
  manual: '线下手工录单',
  voucher: '官方赠予',
};

export const ACCOUNT_STATUS_LABELS: Record<string, string> = {
  active: '正常',
  suspended: '已停用',
  banned: '已封禁',
};

export function hasRequiredPermission(
  permissions: readonly string[],
  roles: readonly string[],
  permission: AdminPermission | string,
): boolean {
  if (!permission) return false;
  if (roles.includes('admin')) return true;
  return permissions.includes(permission);
}

export function isAccountCurrentlyBanned(
  accountStatus?: string | null,
  bannedUntil?: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (accountStatus !== 'banned' && accountStatus !== 'suspended') {
    return false;
  }
  if (!bannedUntil) return true;
  const endMs = new Date(bannedUntil).getTime();
  if (Number.isNaN(endMs)) return true;
  return endMs > nowMs;
}

export function formatBanMessage(
  accountStatus?: string | null,
  banReason?: string | null,
  bannedUntil?: string | null,
): string {
  const statusText = accountStatus === 'suspended' ? '已停用' : '已被封禁';
  const reasonPart = banReason?.trim() ? `，原因：${banReason.trim()}` : '';
  const untilPart = bannedUntil
    ? `，预计解封时间：${new Date(bannedUntil).toLocaleString('zh-CN')}`
    : '（永久）';
  return `该账号当前${statusText}${reasonPart}${untilPart}`;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  CNY: '¥',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
};

export function formatCurrencyCents(amountCents: number, currency = 'USD'): string {
  const cur = (currency || 'USD').toUpperCase();
  const symbol = CURRENCY_SYMBOLS[cur] ?? `${cur} `;
  const value = (Number(amountCents) || 0) / 100;
  return `${symbol}${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${cur}`;
}

export function formatCurrencyMap(map: Record<string, number> | null | undefined): string[] {
  if (!map) return [];
  const entries = Object.entries(map).filter(([, cents]) => Number(cents) !== 0);
  if (entries.length === 0) return [];
  return entries
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, cents]) => formatCurrencyCents(cents, cur));
}

/** Neutralize spreadsheet formula injection and format RFC 4180 CSV cells. */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSafeCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function computeMembershipPeriodEnd(
  start: Date,
  billingInterval: 'month' | 'year' | 'lifetime' | string,
  durationDays?: number | null,
): string | null {
  if (typeof durationDays === 'number' && Number.isFinite(durationDays) && durationDays > 0) {
    return new Date(start.getTime() + durationDays * 86_400_000).toISOString();
  }
  if (billingInterval === 'lifetime') return null;
  const days = billingInterval === 'year' ? 365 : 30;
  return new Date(start.getTime() + days * 86_400_000).toISOString();
}
