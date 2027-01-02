import { describe, expect, it } from 'vitest';
import { isSafeHttpsUrl, pickWeightedAd } from '../adAnalytics';

describe('adAnalytics helpers', () => {
  describe('isSafeHttpsUrl', () => {
    it('accepts only https URLs', () => {
      expect(isSafeHttpsUrl('https://example.com/path')).toBe(true);
      expect(isSafeHttpsUrl('http://example.com')).toBe(false);
      expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeHttpsUrl('')).toBe(false);
      expect(isSafeHttpsUrl(null)).toBe(false);
    });
  });

  describe('pickWeightedAd', () => {
    it('returns null for empty pool', () => {
      expect(pickWeightedAd([])).toBeNull();
    });

    it('returns the only candidate', () => {
      expect(pickWeightedAd([{ weight: 10, id: 'a' }])).toEqual({ weight: 10, id: 'a' });
    });

    it('respects weights with deterministic rng', () => {
      const pool = [
        { id: 'light', weight: 1 },
        { id: 'heavy', weight: 99 },
      ];
      expect(pickWeightedAd(pool, () => 0)).toEqual(pool[0]);
      expect(pickWeightedAd(pool, () => 0.5)).toEqual(pool[1]);
      expect(pickWeightedAd(pool, () => 0.99)).toEqual(pool[1]);
    });
  });
});