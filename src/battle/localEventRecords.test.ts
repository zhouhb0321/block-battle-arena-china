import { beforeEach, describe, expect, it } from 'vitest';
import { readLocalEventRecords, recordLocalEventResult } from './localEventRecords';

describe('本机赛事成绩', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
        removeItem: (key: string) => { store.delete(key); },
      },
    });
  });

  it('累计场次，并只在获胜时刷新最好用时', () => {
    recordLocalEventResult('daily', { won: false, score: 800, lines: 18, time: 90 });
    const afterLoss = recordLocalEventResult('daily', { won: true, score: 2400, lines: 40, time: 72 });
    expect(afterLoss.plays).toBe(2);
    expect(afterLoss.wins).toBe(1);
    expect(afterLoss.bestScore).toBe(2400);
    expect(afterLoss.bestTime).toBe(72);

    const faster = recordLocalEventResult('daily', { won: true, score: 2100, lines: 40, time: 65 });
    expect(faster.bestTime).toBe(65);
    expect(readLocalEventRecords().daily.bestScore).toBe(2400);
  });
});
