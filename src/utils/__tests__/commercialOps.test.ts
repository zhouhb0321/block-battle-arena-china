import { describe, expect, it } from 'vitest';
import {
  buildSafeCsv,
  computeMembershipPeriodEnd,
  escapeCsvCell,
  formatBanMessage,
  formatCurrencyCents,
  formatCurrencyMap,
  hasRequiredPermission,
  isAccountCurrentlyBanned,
} from '../commercialOps';

describe('commercialOps RBAC & account status helpers', () => {
  it('grants any permission to super admin regardless of explicit list', () => {
    expect(hasRequiredPermission([], ['admin'], 'roles.manage')).toBe(true);
    expect(hasRequiredPermission([], ['admin'], 'billing.manage')).toBe(true);
  });

  it('enforces fine-grained permissions for non-admin staff roles', () => {
    const financePerms = ['admin.access', 'users.read', 'billing.read', 'ads.read', 'audit.read'];
    expect(hasRequiredPermission(financePerms, ['finance_viewer'], 'billing.read')).toBe(true);
    expect(hasRequiredPermission(financePerms, ['finance_viewer'], 'billing.manage')).toBe(false);
    expect(hasRequiredPermission(financePerms, ['finance_viewer'], 'roles.manage')).toBe(false);
  });

  it('handles permanent and temporary ban expiration accurately', () => {
    const now = Date.parse('2027-01-02T12:00:00.000Z');
    expect(isAccountCurrentlyBanned('active', null, now)).toBe(false);
    expect(isAccountCurrentlyBanned('banned', null, now)).toBe(true);
    expect(isAccountCurrentlyBanned('suspended', '2027-01-03T00:00:00.000Z', now)).toBe(true);
    expect(isAccountCurrentlyBanned('banned', '2027-01-02T11:59:59.000Z', now)).toBe(false);
  });

  it('formats ban notice with reason and status', () => {
    const msg = formatBanMessage('banned', '使用外挂加速', null);
    expect(msg).toContain('已被封禁');
    expect(msg).toContain('使用外挂加速');
    expect(msg).toContain('永久');
  });
});

describe('commercialOps CSV safety & billing helpers', () => {
  it('neutralizes CSV formula injection payloads and quotes special chars', () => {
    expect(escapeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell('normal, value')).toBe('"normal, value"');
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell(null)).toBe('');
  });

  it('builds UTF-8 BOM CSV with CRLF line endings', () => {
    const csv = buildSafeCsv(['订单号', '备注'], [['ORD-1', '=1+1']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe("\uFEFF订单号,备注\r\nORD-1,'=1+1");
  });

  it('formats single and multi-currency amounts accurately', () => {
    expect(formatCurrencyCents(250, 'USD')).toBe('$2.50 USD');
    expect(formatCurrencyCents(1800, 'CNY')).toBe('¥18.00 CNY');
    expect(formatCurrencyMap({ USD: 2500, CNY: 18000, EUR: 0 })).toEqual([
      '¥180.00 CNY',
      '$25.00 USD',
    ]);
  });

  it('computes membership period ends for month, year, lifetime, and custom days', () => {
    const start = new Date('2027-01-01T00:00:00.000Z');
    expect(computeMembershipPeriodEnd(start, 'month')).toBe('2027-01-31T00:00:00.000Z');
    expect(computeMembershipPeriodEnd(start, 'year')).toBe('2028-01-01T00:00:00.000Z');
    expect(computeMembershipPeriodEnd(start, 'lifetime')).toBeNull();
    expect(computeMembershipPeriodEnd(start, 'month', 7)).toBe('2027-01-08T00:00:00.000Z');
  });
});
