import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  assertUserNotBanned,
  HttpError,
  MAX_SAVE_REPLAY_BYTES,
  readJsonBodyLimited,
} from '../_shared/security.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const MAGIC = new TextEncoder().encode('RPV4');
const BINARY_VERSION = 4;
const VALID_PIECES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

function decodeVarint(data: Uint8Array, offset: number): [number, number] {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < data.length) {
    const byte = data[pos++];
    value |= (byte & 0x7F) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return [value, pos];
}

async function calculateChecksum(data: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isValidBoard(board: unknown): boolean {
  if (!Array.isArray(board)) return false;
  const h = board.length;
  if (h !== 20 && h !== 23) return false;
  for (const row of board) {
    if (!Array.isArray(row) || row.length !== 10) return false;
    for (const cell of row) {
      if (typeof cell !== 'number' || cell < 0 || cell > 8) return false;
    }
  }
  return true;
}

function validateReplayJson(replayData: any): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!replayData || typeof replayData !== 'object') {
    return { valid: false, errors: ['Invalid replay data structure'], warnings: [] };
  }
  if (replayData.version !== '4.0') {
    errors.push(`Unsupported version: ${replayData.version}`);
  }
  if (!replayData.metadata || !replayData.events || !replayData.stats) {
    errors.push('Missing required fields: metadata, events, or stats');
  }
  if (!Array.isArray(replayData.events)) {
    errors.push('Events must be an array');
  }
  if (errors.length > 0) return { valid: false, errors, warnings };

  const sequence = replayData.metadata.initialPieceSequence;
  if (!Array.isArray(sequence) || sequence.length < 7) {
    errors.push('Initial piece sequence is missing or incomplete');
  } else {
    for (const piece of sequence) {
      if (!VALID_PIECES.includes(piece)) {
        errors.push(`Invalid piece type in initial sequence: ${piece}`);
      }
    }
  }

  let lockCount = 0;
  let keyframeCount = 0;
  let prevTimestamp = -Infinity;

  for (let i = 0; i < replayData.events.length; i++) {
    const event = replayData.events[i];
    if (!event || typeof event !== 'object') {
      errors.push(`Invalid event at index ${i}`);
      continue;
    }
    const ts = Number(event.timestamp);
    if (!Number.isFinite(ts) || ts < 0) {
      errors.push(`Invalid timestamp at event ${i}`);
    } else {
      if (ts < prevTimestamp) warnings.push(`Non-monotonic timestamp at event ${i}`);
      prevTimestamp = ts;
    }

    switch (event.type) {
      case 0x01: // SPAWN
      case 0x06: // FRAME
        if (!VALID_PIECES.includes(event.pieceType)) {
          errors.push(`Invalid piece type at event ${i}: ${event.pieceType}`);
        }
        break;
      case 0x03: // LOCK
        lockCount++;
        if (!VALID_PIECES.includes(event.pieceType)) {
          errors.push(`Invalid piece type at event ${i}: ${event.pieceType}`);
        }
        if (!Number.isInteger(event.x) || event.x < 0 || event.x >= 10) {
          errors.push(`Invalid X position in LOCK event ${i}: ${event.x}`);
        }
        if (!Number.isInteger(event.y) || event.y < -3 || event.y >= 23) {
          errors.push(`Invalid Y position in LOCK event ${i}: ${event.y}`);
        }
        if (!Number.isInteger(event.rotation) || event.rotation < 0 || event.rotation > 3) {
          errors.push(`Invalid rotation in LOCK event ${i}: ${event.rotation}`);
        }
        if (!Number.isInteger(event.linesCleared) || event.linesCleared < 0 || event.linesCleared > 4) {
          errors.push(`Invalid lines cleared in LOCK event ${i}: ${event.linesCleared}`);
        }
        if (event.boardAfterLock !== undefined && !isValidBoard(event.boardAfterLock)) {
          errors.push(`Invalid boardAfterLock in LOCK event ${i}`);
        }
        break;
      case 0x04: // KF
        keyframeCount++;
        if (!isValidBoard(event.board)) {
          errors.push(`Invalid board state in keyframe ${i}`);
        }
        break;
      case 0x02: // INPUT
      case 0x05: // META
      case 0xFF: // END
        break;
      default:
        warnings.push(`Unknown event type ${event.type} at index ${i}`);
        break;
    }
  }

  if (lockCount === 0) errors.push('Replay must contain at least one LOCK event');
  if (keyframeCount === 0) errors.push('Replay must contain at least one keyframe');

  if (replayData.stats.lockCount !== lockCount) {
    errors.push(`Lock count mismatch: stats=${replayData.stats.lockCount}, actual=${lockCount}`);
  }
  if (replayData.stats.keyframeCount !== keyframeCount) {
    warnings.push(`Keyframe count mismatch: stats=${replayData.stats.keyframeCount}, actual=${keyframeCount}`);
  }

  const duration = Number(replayData.stats.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    errors.push('Duration must be positive');
  }
  const finalScore = Number(replayData.stats.finalScore);
  if (!Number.isFinite(finalScore) || finalScore < 0) {
    errors.push('Score cannot be negative');
  }
  const maxPossibleScore = lockCount * 800 * 20;
  if (finalScore > maxPossibleScore) {
    errors.push(`Score too high: ${finalScore} exceeds theoretical max ${maxPossibleScore}`);
  }

  const durationSeconds = duration / 1000;
  if (durationSeconds > 0) {
    const calculatedPPS = lockCount / durationSeconds;
    if (calculatedPPS > 15) {
      warnings.push(`Extremely high PPS: ${calculatedPPS.toFixed(2)} (possible speedhack)`);
    }
    const reportedPPS = Number(replayData.stats.pps);
    if (Number.isFinite(reportedPPS) && Math.abs(calculatedPPS - reportedPPS) > Math.max(0.5, calculatedPPS * 0.1)) {
      // PPS is derived from wall-clock time on the client; a mismatch is a
      // data-quality signal, not grounds to reject a replay that passed the
      // binary checksum/headers checks.
      warnings.push(`PPS mismatch: calculated=${calculatedPPS.toFixed(2)}, reported=${reportedPPS.toFixed(2)}`);
    }
  }

  const lastEventTime = replayData.events[replayData.events.length - 1]?.timestamp || 0;
  if (Math.abs(lastEventTime - duration) > 5000) {
    warnings.push(`Duration mismatch: last event at ${lastEventTime}ms, stats=${duration}ms`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

// Verify the binary payload: magic/version, trailing checksum, and that the
// embedded header stats match the metadata being persisted.
async function verifyBinary(base64: string, replayData: any): Promise<ValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(base64);
  } catch {
    return { valid: false, errors: ['compressed_actions is not valid Base64'], warnings: [] };
  }
  if (bytes.length < 16 + 5) {
    return { valid: false, errors: ['Replay binary is too short'], warnings };
  }
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== MAGIC[i]) {
      return { valid: false, errors: ['Invalid V4 replay magic bytes'], warnings };
    }
  }
  if (bytes[4] !== BINARY_VERSION) {
    return { valid: false, errors: [`Unsupported binary version: ${bytes[4]}`], warnings };
  }

  try {
    let pos = 5;
    const [headerSize, pos1] = decodeVarint(bytes, pos);
    pos = pos1;
    const headerBytes = bytes.slice(pos, pos + headerSize);
    pos += headerSize;
    const header = JSON.parse(new TextDecoder().decode(headerBytes));
    const [, eventsStart] = decodeVarint(bytes, pos);
    const eventsEnd = bytes.length - 16;
    if (eventsEnd < eventsStart) {
      errors.push('Replay binary is truncated');
      return { valid: false, errors, warnings };
    }
    const dataForChecksum = new Uint8Array(headerBytes.length + (eventsEnd - eventsStart));
    dataForChecksum.set(headerBytes, 0);
    dataForChecksum.set(bytes.slice(eventsStart, eventsEnd), headerBytes.length);
    const calculated = await calculateChecksum(dataForChecksum);
    const stored = new TextDecoder().decode(bytes.slice(eventsEnd));
    if (calculated !== stored) {
      errors.push('Replay binary checksum mismatch');
    }
    // Header stats are what the binary actually encodes; make sure the
    // persisted metadata was not swapped for a different score.
    const hs = header?.stats;
    if (hs) {
      if (Number(hs.finalScore) !== Number(replayData.stats.finalScore)) {
        errors.push(`Score mismatch between binary header (${hs.finalScore}) and metadata (${replayData.stats.finalScore})`);
      }
      if (Number(hs.finalLines) !== Number(replayData.stats.finalLines)) {
        errors.push(`Lines mismatch between binary header (${hs.finalLines}) and metadata (${replayData.stats.finalLines})`);
      }
      if (Number(hs.lockCount) !== Number(replayData.stats.lockCount)) {
        errors.push(`Lock count mismatch between binary header (${hs.lockCount}) and metadata (${replayData.stats.lockCount})`);
      }
      if (header?.metadata?.seed !== replayData.metadata.seed) {
        errors.push('Seed mismatch between binary header and metadata');
      }
    }
  } catch (err) {
    errors.push(`Replay binary parse error: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!token) {
      return new Response(JSON.stringify({ valid: false, saved: false, errors: ['Authentication required'], warnings: [] }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    const user = userData?.user;
    if (userError || !user) {
      return new Response(JSON.stringify({ valid: false, saved: false, errors: ['Invalid token'], warnings: [] }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    try {
      await assertUserNotBanned(supabase, user.id);
    } catch (banErr) {
      const status = banErr instanceof HttpError ? banErr.status : 403;
      const message = banErr instanceof HttpError ? banErr.message : 'Account is banned';
      return new Response(JSON.stringify({ valid: false, saved: false, errors: [message], warnings: [] }),
        { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    let body: Record<string, unknown>;
    try {
      body = (await readJsonBodyLimited(req, MAX_SAVE_REPLAY_BYTES)) as Record<string, unknown>;
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 400;
      const message = err instanceof HttpError ? err.message : 'Invalid request body';
      return new Response(JSON.stringify({ valid: false, saved: false, errors: [message], warnings: [] }),
        { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const replayData = body?.replayData;
    const binaryBase64 = body?.compressedActions as string | undefined;
    const extra = (body?.meta || {}) as Record<string, unknown>;
    if (!replayData || !binaryBase64) {
      return new Response(JSON.stringify({ valid: false, saved: false, errors: ['replayData and compressedActions are required'], warnings: [] }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const jsonResult = validateReplayJson(replayData);
    const binaryResult = await verifyBinary(binaryBase64, replayData);
    const errors = [...jsonResult.errors, ...binaryResult.errors];
    const warnings = [...jsonResult.warnings, ...binaryResult.warnings];
    if (errors.length > 0) {
      return new Response(JSON.stringify({ valid: false, saved: false, errors, warnings }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const stats = replayData.stats;
    const metadata = replayData.metadata;
    const checksumBytes = new TextDecoder().decode(base64ToBytes(binaryBase64).slice(-16));

    // Server-side save categories recomputed from validated values.
    const gameMode: string = metadata.gameMode;
    let saveCategory: string = typeof extra.saveCategory === 'string' ? extra.saveCategory : 'recent';
    let personalBest = false;
    let featured = false;
    let leaderboardRank: number | null = null;
    const isLeaderboardMode = ['sprint40', 'timeAttack2', 'ultra2min', '40lines', 'sprint'].includes(gameMode);
    if (isLeaderboardMode) {
      const orderCol = gameMode === 'sprint40' || gameMode === '40lines' || gameMode === 'sprint' ? 'duration_seconds' : 'final_score';
      const ascending = orderCol === 'duration_seconds';
      const { data: existing } = await supabase
        .from('compressed_replays')
        .select('id, final_score, duration_seconds')
        .eq('is_verified', true)
        .in('game_mode', gameMode === 'sprint40' || gameMode === '40lines' || gameMode === 'sprint' ? ['sprint40', '40lines', 'sprint'] : ['timeAttack2', 'ultra2min'])
        .order(orderCol, { ascending })
        .limit(500);
     const value = ascending ? Math.floor(stats.duration / 1000) : Number(stats.finalScore);
      const rowValue = (r: any) => ascending ? Number(r.duration_seconds) : Number(r.final_score);
      if (!existing || existing.length < 500 || (ascending ? value < rowValue(existing[existing.length - 1]) : value > rowValue(existing[existing.length - 1]))) {
        saveCategory = 'top500';
        featured = true;
        leaderboardRank = (existing || []).filter(r => ascending ? rowValue(r) < value : rowValue(r) > value).length + 1;
      }
    }

    const { data: previousBest } = await supabase
      .from('compressed_replays')
      .select('id, final_score, duration_seconds')
      .eq('user_id', user.id)
      .eq('game_mode', gameMode)
      .eq('is_verified', true)
      .limit(500);
    const isSprint = gameMode === 'sprint40' || gameMode === '40lines' || gameMode === 'sprint';
    if (!previousBest || previousBest.length === 0) {
      personalBest = true;
    } else if (isSprint) {
      const bestTime = Math.min(...previousBest.map(r => Number(r.duration_seconds) || Number.MAX_SAFE_INTEGER));
      personalBest = Math.floor(stats.duration / 1000) < bestTime;
    } else {
      const bestScore = Math.max(...previousBest.map(r => Number(r.final_score) || 0));
      personalBest = Number(stats.finalScore) > bestScore;
    }
    if (personalBest && saveCategory !== 'top500') saveCategory = 'personal_best';

    const { data: inserted, error: insertError } = await supabase
      .from('compressed_replays')
      .insert({
        user_id: user.id,
        username: metadata.username || user.email?.split('@')[0] || 'Player',
        game_mode: gameMode,
        version: '4.0',
        compressed_actions: binaryBase64,
        actions_count: replayData.events.length,
        place_actions_count: stats.lockCount,
        final_score: stats.finalScore,
        final_lines: stats.finalLines,
        final_level: stats.finalLevel,
        pps: stats.pps,
        apm: stats.apm,
        duration_seconds: Math.floor(stats.duration / 1000),
        seed: metadata.seed,
        game_settings: metadata.settings || {},
        checksum: checksumBytes,
        is_playable: true,
        is_verified: true,
        verified_at: new Date().toISOString(),
        save_category: saveCategory,
        leaderboard_rank: leaderboardRank,
        is_featured: featured,
        is_personal_best: personalBest,
      })
      .select('id')
      .single();

    if (insertError) {
      console.error('[save-replay] insert failed:', insertError);
      return new Response(JSON.stringify({ valid: true, saved: false, errors: [insertError.message], warnings }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    return new Response(JSON.stringify({
      valid: true,
      saved: true,
      replayId: inserted.id,
      saveCategory,
      isNewRecord: personalBest || featured,
      errors: [],
      warnings,
    }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (error) {
    console.error('[save-replay] error:', error);
    return new Response(JSON.stringify({ valid: false, saved: false, errors: [error instanceof Error ? error.message : 'Unknown error'], warnings: [] }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
