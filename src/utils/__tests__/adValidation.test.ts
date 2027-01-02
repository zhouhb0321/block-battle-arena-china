import { describe, expect, it } from 'vitest';
import {
  ALLOWED_AD_SLOTS,
  calculateCtr,
  calculateSettlementAmountCents,
  formatCurrencyCents,
  isAllowedAdSlot,
  normalizeNullableDateInput,
  validateAdWeight,
  validateDateRange,
  validateHttpsUrl,
} from '../adValidation';

describe('adValidation', () => {
  describe('isAllowedAdSlot', () => {
    it('allows only the 4 canonical non-core responsive slots', () => {
      expect(ALLOWED_AD_SLOTS).toEqual([
        'lobby_bottom',
        'leaderboard_sidebar',
        'post_match_card',
        'profile_banner',
      ]);
      for (const slot of ALLOWED_AD_SLOTS) {
        expect(isAllowedAdSlot(slot)).toBe(true);
      }
    });

    it('rejects popup and legacy/unknown positions', () => {
      expect(isAllowedAdSlot('popup')).toBe(false);
      expect(isAllowedAdSlot('left')).toBe(false);
      expect(isAllowedAdSlot('right')).toBe(false);
      expect(isAllowedAdSlot('top')).toBe(false);
      expect(isAllowedAdSlot('bottom')).toBe(false);
      expect(isAllowedAdSlot('')).toBe(false);
      expect(isAllowedAdSlot(null)).toBe(false);
    });
  });

  describe('validateHttpsUrl', () => {
    it('allows empty URL when optional and valid https:// URLs', () => {
      expect(validateHttpsUrl('')).toEqual({ valid: true, value: null });
      expect(validateHttpsUrl('   ')).toEqual({ valid: true, value: null });
      expect(validateHttpsUrl('https://example.com/promo?ref=arena')).toEqual({
        valid: true,
        value: 'https://example.com/promo?ref=arena',
      });
    });

    it('rejects http://, javascript:, data:, and malformed URLs', () => {
      expect(validateHttpsUrl('http://example.com').valid).toBe(false);
      expect(validateHttpsUrl('javascript:alert(1)').valid).toBe(false);
      expect(validateHttpsUrl('data:text/html,<script>alert(1)</script>').valid).toBe(false);
      expect(validateHttpsUrl('not-a-url').valid).toBe(false);
      expect(validateHttpsUrl('', { required: true }).valid).toBe(false);
    });
  });

  describe('dates and weight validation', () => {
    it('converts empty date strings to null and enforces end >= start', () => {
      expect(normalizeNullableDateInput('')).toBeNull();
      expect(normalizeNullableDateInput('   ')).toBeNull();

      expect(validateDateRange('', '')).toEqual({ valid: true, start: null, end: null });
      expect(validateDateRange('2027-01-01', '2027-01-31').valid).toBe(true);
      expect(validateDateRange('2027-02-01', '2027-01-01').valid).toBe(false);
    });

    it('validates positive integer weight within 1..1000', () => {
      expect(validateAdWeight('')).toEqual({ valid: true, value: 100 });
      expect(validateAdWeight(150)).toEqual({ valid: true, value: 150 });
      expect(validateAdWeight('1')).toEqual({ valid: true, value: 1 });
      expect(validateAdWeight(0).valid).toBe(false);
      expect(validateAdWeight(-10).valid).toBe(false);
      expect(validateAdWeight(1.5).valid).toBe(false);
      expect(validateAdWeight(1001).valid).toBe(false);
    });
  });

  describe('analytics and settlement math', () => {
    it('calculates CTR safely', () => {
      expect(calculateCtr(0, 0)).toBe(0);
      expect(calculateCtr(0, 5)).toBe(0);
      expect(calculateCtr(1000, 25)).toBe(2.5);
      expect(calculateCtr(3, 1)).toBe(33.33);
    });

    it('calculates fixed, CPM, and CPC settlement amounts in cents', () => {
      expect(
        calculateSettlementAmountCents('fixed', {
          impressions: 50000,
          clicks: 200,
          fixedAmountCents: 150000,
        }),
      ).toBe(150000);

      // 25,000 impressions at ¥20.00 CPM (2000 cents / 1000 imp) = 50,000 cents (¥500.00)
      expect(
        calculateSettlementAmountCents('cpm', {
          impressions: 25000,
          clicks: 0,
          unitPriceCents: 2000,
        }),
      ).toBe(50000);

      // 180 clicks at ¥1.50 CPC (150 cents / click) = 27,000 cents (¥270.00)
      expect(
        calculateSettlementAmountCents('cpc', {
          impressions: 10000,
          clicks: 180,
          unitPriceCents: 150,
        }),
      ).toBe(27000);
    });

    it('formats currency cents properly', () => {
      expect(formatCurrencyCents(123456, 'CNY')).toBe('¥1,234.56');
      expect(formatCurrencyCents(2500, 'USD')).toBe('$25.00');
    });
  });
});
