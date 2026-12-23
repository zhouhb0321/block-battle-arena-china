import { beforeEach, describe, expect, it } from 'vitest';
import { clearLocalReplay, hasLocalReplay, loadLocalReplay, saveLocalReplay } from './localReplayStore';
import type { V4ReplayData } from '@/utils/replayV4/types';

const sample: V4ReplayData = {
  version: '4.0',
  metadata: {
    userId: 'local',
    username: '本地玩家',
    gameMode: 'sprint40',
    seed: 'seed',
    recordedAt: '2026-12-23T00:00:00.000Z',
    settings: { das: 100, arr: 10, sdf: 20 },
  },
  events: [],
  stats: {
    finalScore: 100,
    finalLines: 1,
    finalLevel: 1,
    duration: 2000,
    pps: 0.5,
    apm: 10,
    lockCount: 1,
    keyframeCount: 1,
  },
  checksum: 'abc',
};

describe('local replay store', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
        removeItem: (key: string) => { store.delete(key); },
      },
    });
    clearLocalReplay();
  });

  it('round-trips the last finished game replay', () => {
    expect(hasLocalReplay()).toBe(false);
    saveLocalReplay(sample);
    expect(hasLocalReplay()).toBe(true);
    expect(loadLocalReplay()?.stats.finalScore).toBe(100);
  });
});
