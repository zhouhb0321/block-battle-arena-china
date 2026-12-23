import { toUint8Array } from './byteArrayUtils';
import { decodeV4Replay } from './replayV4/codec';
import type { V4ReplayData } from './replayV4/types';

export interface ReplayScoreRow {
  id?: string;
  version?: string | null;
  checksum?: string | null;
  compressed_actions?: unknown;
  final_score?: number | null;
  final_lines?: number | null;
  duration_seconds?: number | null;
  game_mode?: string | null;
}

export function compressedActionsToBytes(dataInput: unknown): Uint8Array {
  if (!dataInput) {
    throw new Error('Empty replay data');
  }
  if (dataInput instanceof Uint8Array) {
    return dataInput;
  }
  if (typeof dataInput !== 'string') {
    return toUint8Array(dataInput);
  }

  let normalizedInput = dataInput.trim();
  if (normalizedInput.startsWith('data:')) {
    const commaIndex = normalizedInput.indexOf(',');
    if (commaIndex !== -1) {
      normalizedInput = normalizedInput.substring(commaIndex + 1);
    }
  }
  normalizedInput = normalizedInput.replace(/-/g, '+').replace(/_/g, '/');
  while (normalizedInput.length % 4) {
    normalizedInput += '=';
  }
  return toUint8Array(normalizedInput);
}

export async function decodeReplayPayload(compressedActions: unknown): Promise<V4ReplayData | null> {
  const bytes = compressedActionsToBytes(compressedActions);
  if (bytes.length >= 4 && bytes[0] === 82 && bytes[1] === 80 && bytes[2] === 86 && bytes[3] === 52) {
    return decodeV4Replay(bytes);
  }
  return null;
}

export async function replayRowMatchesPayload(row: ReplayScoreRow): Promise<boolean> {
  if (!row.compressed_actions) return false;
  const version = parseFloat(row.version || '1.0');
  if (version < 4) {
    // Legacy rows stay visible only when a checksum is present.
    return Boolean(row.checksum && String(row.checksum).length >= 4);
  }

  try {
    const decoded = await decodeReplayPayload(row.compressed_actions);
    if (!decoded) return false;
    if (row.checksum && decoded.checksum && row.checksum !== decoded.checksum) {
      return false;
    }
    if (row.final_score != null && Number(row.final_score) !== Number(decoded.stats.finalScore)) {
      return false;
    }
    if (row.final_lines != null && Number(row.final_lines) !== Number(decoded.stats.finalLines)) {
      return false;
    }
    const decodedSeconds = Math.floor(Number(decoded.stats.duration || 0) / 1000);
    if (row.duration_seconds != null && Math.abs(Number(row.duration_seconds) - decodedSeconds) > 1) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function filterVerifiedReplayRows<T extends ReplayScoreRow>(rows: T[]): Promise<T[]> {
  const checked = await Promise.all(rows.map(async (row) => ({
    row,
    ok: await replayRowMatchesPayload(row),
  })));
  return checked.filter(item => item.ok).map(item => item.row);
}
