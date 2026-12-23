import { describe, expect, it } from 'vitest';
import { buildPieceSequence } from '@/utils/pieceGeneration';
import { cancelAttack, decideLeg, seriesOver } from './formats';

const side = (partial: Partial<{ gameOver: boolean; lines: number; score: number; time: number }>) => ({
  gameOver: false, lines: 0, score: 0, time: 0, ...partial,
});

describe('本机落块赛制', () => {
  it('同一种子生成相同七袋序列', () => {
    expect(buildPieceSequence('cup-1', 21)).toEqual(buildPieceSequence('cup-1', 21));
    expect(buildPieceSequence('cup-1', 14)).not.toEqual(buildPieceSequence('cup-2', 14));
    expect(new Set(buildPieceSequence('cup-1', 7)).size).toBe(7);
  });

  it('攻击先抵消待落垃圾', () => {
    expect(cancelAttack(3, 5)).toEqual({ pending: 0, send: 2, cancelled: 3 });
    expect(cancelAttack(4, 1)).toEqual({ pending: 3, send: 0, cancelled: 1 });
  });

  it('攻防、竞速、限时分别按顶死、行数和分数结算', () => {
    expect(decideLeg('duel', side({ gameOver: true }), side({ lines: 4 }))).toBe('opponent');
    expect(decideLeg('sprint', side({ lines: 20 }), side({ lines: 12 }))).toBe('player');
    expect(decideLeg('score', side({ score: 1200, time: 90 }), side({ score: 800, time: 90 }))).toBe('player');
    expect(decideLeg('score', side({ score: 10, time: 20 }), side({ score: 8, time: 20 }))).toBeNull();
    expect(seriesOver(2, 1, 2)).toBe(true);
  });
});
