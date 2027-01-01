import { describe, expect, it } from 'vitest';
import { isMissingColumnError, isUuid } from '@/utils/replaySchema';
import { pickOlderRankedRoom } from '@/battle/rankedQueueFallback';
import { readSealedLocalBattleResult, sealLocalBattleResult } from '@/battle/localResultSeal';

describe('replay schema helpers', () => {
  it('recognizes UUID replay ids and missing-column errors', () => {
    expect(isUuid('b7d60dfd-2e39-4e8a-84aa-7b31d3b0b7f4')).toBe(true);
    expect(isUuid('demo')).toBe(false);
    expect(isMissingColumnError({ code: '42703', message: 'column compressed_replays.share_token does not exist' })).toBe(true);
    expect(isMissingColumnError({ message: 'Replay not found' })).toBe(false);
  });
});

describe('local result seal', () => {
  it('rejects a modified local score', async () => {
    const sealed = await sealLocalBattleResult({
      format: 'duel',
      seed: 'local-duel-0-1',
      winner: 'player',
      playerScore: 1200,
      playerLines: 8,
      opponentScore: 400,
      opponentLines: 3,
      playerWins: 1,
      opponentWins: 0,
    });
    expect(await readSealedLocalBattleResult(sealed)).toMatchObject({ playerScore: 1200 });
    sealed.payload.playerScore = 999999;
    expect(await readSealedLocalBattleResult(sealed)).toBeNull();
  });
});

describe('ranked fallback pairing', () => {
  it('joins the oldest waiting room from another player', () => {
    const picked = pickOlderRankedRoom([
      { id: 'self', room_code: '1', created_by: 'me', created_at: '2026-01-01', current_players: 1, custom_settings: { ranked: true } },
      { id: 'newer', room_code: '2', created_by: 'other-b', created_at: '2026-01-03', current_players: 1, custom_settings: { ranked: true } },
      { id: 'older', room_code: '3', created_by: 'other-a', created_at: '2026-01-02', current_players: 1, custom_settings: { ranked: true } },
    ], 'me');
    expect(picked?.id).toBe('older');
  });
});
