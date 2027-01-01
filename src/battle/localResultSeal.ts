export interface LocalBattleResult {
  format: string;
  seed: string;
  winner: 'player' | 'opponent' | 'draw';
  playerScore: number;
  playerLines: number;
  opponentScore: number;
  opponentLines: number;
  playerWins: number;
  opponentWins: number;
}

export interface SealedLocalBattleResult {
  payload: LocalBattleResult;
  seal: string;
}

function canonicalPayload(payload: LocalBattleResult): string {
  return JSON.stringify({
    format: payload.format,
    seed: payload.seed,
    winner: payload.winner,
    playerScore: payload.playerScore,
    playerLines: payload.playerLines,
    opponentScore: payload.opponentScore,
    opponentLines: payload.opponentLines,
    playerWins: payload.playerWins,
    opponentWins: payload.opponentWins,
  });
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function sealLocalBattleResult(payload: LocalBattleResult): Promise<SealedLocalBattleResult> {
  return {
    payload,
    seal: await sha256Hex(canonicalPayload(payload)),
  };
}

export async function readSealedLocalBattleResult(
  sealed: SealedLocalBattleResult | null | undefined,
): Promise<LocalBattleResult | null> {
  if (!sealed?.payload || !sealed.seal) return null;
  const expected = await sha256Hex(canonicalPayload(sealed.payload));
  if (expected !== sealed.seal) return null;
  return sealed.payload;
}
