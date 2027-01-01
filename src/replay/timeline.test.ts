import { describe, expect, it } from 'vitest';
import { ReplayOpcode } from '@/utils/replayV4/types';
import type { V4ReplayData } from '@/utils/replayV4/types';
import { buildTimeline, sampleAt } from './timeline';

const replay: V4ReplayData = {
  version: '4.0',
  metadata: {
    userId: 'local',
    username: '本地玩家',
    gameMode: 'sprint40',
    seed: 'seed',
    recordedAt: '2026-12-23T00:00:00.000Z',
    initialPieceSequence: ['Z', 'I', 'L', 'S', 'T', 'O'],
    settings: { das: 100, arr: 10, sdf: 20 },
  },
  events: [
    { type: ReplayOpcode.SPAWN, timestamp: 3000, pieceType: 'Z', x: 4, y: 0 },
    { type: ReplayOpcode.FRAME, timestamp: 3600, pieceType: 'Z', x: 3, y: 4, rotation: 0 },
    {
      type: ReplayOpcode.LOCK,
      timestamp: 5000,
      pieceType: 'Z',
      rotation: 0,
      x: 3,
      y: 20,
      linesCleared: 0,
      isTSpin: false,
      isMini: false,
      boardAfterLock: Array.from({ length: 20 }, (_, row) =>
        Array.from({ length: 10 }, (_, col) => (row === 19 && col >= 3 && col <= 4 ? 5 : 0)),
      ),
      nextPieces: ['I', 'L', 'S', 'T', 'O'],
      holdPiece: null,
      score: 10,
      lines: 0,
      level: 1,
    },
  ],
  stats: {
    finalScore: 10,
    finalLines: 0,
    finalLevel: 1,
    duration: 5000,
    pps: 0.2,
    apm: 10,
    lockCount: 1,
    keyframeCount: 0,
  },
  checksum: 'abc',
};

describe('replay timeline', () => {
  it('shows the next queue before the first lock', () => {
    const timeline = buildTimeline(replay);
    const start = sampleAt(timeline, 0);
    expect(start.next.slice(0, 3)).toEqual(['I', 'L', 'S']);

    const falling = sampleAt(timeline, 3600);
    expect(falling.piece?.type).toBe('Z');
    expect(falling.next.slice(0, 3)).toEqual(['I', 'L', 'S']);
    expect(falling.score).toBe(0);
  });

  it('rebuilds the locked board and score after a lock', () => {
    const timeline = buildTimeline(replay);
    const locked = sampleAt(timeline, 5000);
    expect(locked.score).toBe(10);
    expect(locked.board[19][3]).toBe(5);
    expect(locked.board[19][4]).toBe(5);
  });
});
