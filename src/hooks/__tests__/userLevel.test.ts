import { describe, it, expect } from 'vitest';
import { scoreToLevel } from '../useUserLevel';

describe('scoreToLevel', () => {
  it('starts at level 1 with no score', () => {
    const info = scoreToLevel(0);
    expect(info.level).toBe(1);
    expect(info.progress).toBe(0);
    expect(info.nextLevelScore).toBe(400);
  });

  it('advances to level 2 at 400 total score', () => {
    expect(scoreToLevel(400).level).toBe(2);
    expect(scoreToLevel(399).level).toBe(1);
  });

  it('advances to level 3 at 900 total score', () => {
    expect(scoreToLevel(900).level).toBe(3);
  });

  it('caps at level 99', () => {
    expect(scoreToLevel(999999999).level).toBe(99);
  });

  it('reports monotonic progress inside a level', () => {
    const a = scoreToLevel(500);
    const b = scoreToLevel(800);
    expect(a.level).toBe(2);
    expect(b.level).toBe(2);
    expect(b.progress).toBeGreaterThan(a.progress);
    expect(a.progress).toBeGreaterThan(0);
    expect(b.progress).toBeLessThanOrEqual(1);
  });

  it('clamps negative input to level 1', () => {
    const info = scoreToLevel(-50);
    expect(info.level).toBe(1);
    expect(info.currentScore).toBe(0);
    expect(info.progress).toBe(0);
  });
});
