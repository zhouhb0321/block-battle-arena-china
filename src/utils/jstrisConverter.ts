/**
 * Jstris replay (v3.x) decoder + converter to V4 format.
 *
 * Jstris replay code format (community reverse-engineered):
 *   - Outer: LZ-string (URI-component) compressed JSON: { c: <config>, d: <base64 bitstream> }
 *   - Bitstream (base64, 4-byte big-endian words): 12-bit timestamp (ms % 4096),
 *     4-bit action code, plus action payloads. 4095 marks the end.
 *   - Piece queue: Alea PRNG seeded with c.seed, 7-bag by default (rnd: 1=14-bag,
 *     2=memoryless, 7=Cultris II sim).
 */
import { V4ReplayData, V4Event, V4KeyframeEvent, V4LockEvent, ReplayOpcode, InputAction, V4SpawnEvent, V4InputEvent } from './replayV4/types';
import * as LZString from 'lz-string';

export interface JstrisReplayData {
  encodedData?: string;
  replay?: {
    gameid?: number;
    name?: string;
    seed?: number;
    time?: number;
    score?: number;
    lines?: number;
    pps?: number;
    data?: string;
    events?: Array<{ frame?: number; type?: string; piece?: string; x?: number; y?: number; rotation?: number }>;
  };
  game?: any;
  user?: any;
  [key: string]: any;
}

interface JstrisConfig {
  v?: number;
  seed?: string;
  gameStart?: number;
  gameEnd?: number;
  m?: number;
  rnd?: number;
  r?: number;
  das?: number;
  arr?: number;
  softDropId?: number;
  [key: string]: any;
}

interface JstrisReplayJson {
  c: JstrisConfig;
  d: string;
}

interface DecodedAction {
  timestamp: number;
  code: number;
  data: number[];
  auxCode?: number;
}

const ACTION = {
  MOVE_LEFT: 0, MOVE_RIGHT: 1, DAS_LEFT: 2, DAS_RIGHT: 3,
  ROTATE_LEFT: 4, ROTATE_RIGHT: 5, ROTATE_180: 6, HARD_DROP: 7,
  SOFT_DROP_BEGIN_END: 8, GRAVITY_STEP: 9, HOLD_BLOCK: 10,
  GARBAGE_ADD: 11, SGARBAGE_ADD: 12, REDBAR_SET: 13, ARR_MOVE: 14, AUX: 15,
} as const;

const AUX = { AFK: 0, BLOCK_SET: 1, MOVE_TO: 2, RANDOMIZER: 3, MATRIX_MOD: 4, WIDE_GARBAGE_ADD: 5 } as const;

const PIECE_NAMES = ['I', 'O', 'T', 'L', 'J', 'S', 'Z'] as const;

// Jstris BlockSet 0 piece shapes per rotation (4x4 grids, non-zero = filled).
const PIECE_SHAPES: number[][][][] = [
  [ // I
    [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    [[0, 0, 1, 0], [0, 0, 1, 0], [0, 0, 1, 0], [0, 0, 1, 0]],
    [[0, 0, 0, 0], [0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0]],
    [[0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]],
  ],
  [ // O
    [[0, 0, 0, 0], [0, 1, 1, 0], [0, 1, 1, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 1, 0], [0, 1, 1, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 1, 0], [0, 1, 1, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 1, 0], [0, 1, 1, 0], [0, 0, 0, 0]],
  ],
  [ // T
    [[0, 0, 0, 0], [0, 1, 0, 0], [1, 1, 1, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 0, 0], [0, 1, 1, 0], [0, 1, 0, 0]],
    [[0, 0, 0, 0], [0, 0, 0, 0], [1, 1, 1, 0], [0, 1, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 0, 0], [1, 1, 0, 0], [0, 1, 0, 0]],
  ],
  [ // L
    [[0, 0, 0, 0], [0, 0, 1, 0], [1, 1, 1, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 1, 0]],
    [[0, 0, 0, 0], [0, 0, 0, 0], [1, 1, 1, 0], [1, 0, 0, 0]],
    [[0, 0, 0, 0], [1, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]],
  ],
  [ // J
    [[0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 1, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 1, 0], [0, 1, 0, 0], [0, 1, 0, 0]],
    [[0, 0, 0, 0], [0, 0, 0, 0], [1, 1, 1, 0], [0, 0, 1, 0]],
    [[0, 0, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [1, 1, 0, 0]],
  ],
  [ // S
    [[0, 0, 0, 0], [0, 1, 1, 0], [1, 1, 0, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 1, 0, 0], [0, 1, 1, 0], [0, 0, 1, 0]],
    [[0, 0, 0, 0], [0, 0, 0, 0], [0, 1, 1, 0], [1, 1, 0, 0]],
    [[0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [0, 1, 0, 0]],
  ],
  [ // Z
    [[0, 0, 0, 0], [1, 1, 0, 0], [0, 1, 1, 0], [0, 0, 0, 0]],
    [[0, 0, 0, 0], [0, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 0]],
    [[0, 0, 0, 0], [0, 0, 0, 0], [1, 1, 0, 0], [0, 1, 1, 0]],
    [[0, 0, 0, 0], [0, 1, 0, 0], [1, 1, 0, 0], [1, 0, 0, 0]],
  ],
];

const SPAWN_X = [3, 3, 3, 3, 3, 3, 3];
const SPAWN_Y = [-1, -2, -2, -2, -2, -2, -2];

type KickTable = Record<number, Record<number, Array<[number, number]>>>;
const JLSTZ_KICKS: KickTable = {
  0: { [-1]: [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]], 1: [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]], 2: [[0, 0], [0, 1]] },
  1: { [-1]: [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]], 1: [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]], 2: [[0, 0], [1, 0]] },
  2: { [-1]: [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]], 1: [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]], 2: [[0, 0], [0, -1]] },
  3: { [-1]: [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]], 1: [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]], 2: [[0, 0], [-1, 0]] },
};
const I_KICKS: KickTable = {
  0: { [-1]: [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]], 1: [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]], 2: [[0, 0], [0, 1]] },
  1: { [-1]: [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]], 1: [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]], 2: [[0, 0], [1, 0]] },
  2: { [-1]: [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]], 1: [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]], 2: [[0, 0], [0, -1]] },
  3: { [-1]: [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]], 1: [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]], 2: [[0, 0], [-1, 0]] },
};
const O_KICKS: KickTable = {
  0: { [-1]: [[0, 0]], 1: [[0, 0]], 2: [[0, 0]] },
  1: { [-1]: [[0, 0]], 1: [[0, 0]], 2: [[0, 0]] },
  2: { [-1]: [[0, 0]], 1: [[0, 0]], 2: [[0, 0]] },
  3: { [-1]: [[0, 0]], 1: [[0, 0]], 2: [[0, 0]] },
};

// ---------- Alea PRNG (Jstris-compatible) ----------
class Alea {
  private s0: number; private s1: number; private s2: number; private c: number;
  constructor(seed: string) {
    const mash = (() => {
      let n = 0xefc8249d;
      return (data: string) => {
        let nn = n;
        for (let i = 0; i < data.length; i++) {
          nn += data.charCodeAt(i);
          let h = 0.02519603282416938 * nn;
          nn = Math.floor(h); h -= nn; h *= nn; nn = Math.floor(h); nn += h * 4294967296;
        }
        n = nn;
        return (nn >>> 0) * 2.3283064365386963e-10;
      };
    })();
    this.c = 1;
    this.s0 = mash(' '); this.s1 = mash(' '); this.s2 = mash(' ');
    const m = mash(seed);
    this.s0 = (this.s0 - m + 1) % 1; this.s1 = (this.s1 - m + 1) % 1; this.s2 = (this.s2 - m + 1) % 1;
    for (let i = 0; i < 1; i++) this.next();
  }
  next(): number {
    const t = 2091639 * this.s0 + this.c * 2.3283064365386963e-10;
    this.s0 = this.s1; this.s1 = this.s2; this.c = t | 0; this.s2 = t - this.c;
    return this.s2;
  }
}

class JstrisRandomizer {
  private rng: () => number;
  private mode: number;
  private usebag: number[] = [];
  private bag: number[] = [];
  private n: number;
  private mult: number;
  constructor(rng: () => number, mode: number, n = 7) {
    this.rng = rng; this.mode = mode; this.n = n;
    this.mult = mode === 1 ? 2 : 1;
    for (let id = 0; id < n; id++) for (let k = 0; k < this.mult; k++) this.usebag.push(id);
    this.bag = [...this.usebag];
  }
  next(): number {
    if (this.mode === 2) return Math.floor(this.rng() * this.n);
    if (this.mode === 7) {
      // Cultris II simulation randomizer — rare; fall back to a memoryless draw.
      return Math.floor(this.rng() * this.n);
    }
    const idx = Math.floor(this.rng() * this.bag.length);
    const id = this.bag.splice(idx, 1)[0];
    if (this.bag.length === 0) this.bag = [...this.usebag];
    return id;
  }
}

// ---------- Bitstream ----------
class BitReader {
  private words: number[];
  private wordIdx = 0;
  private bitPos = 0;
  constructor(base64: string) {
    const binary = atob(base64.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    this.words = [];
    for (let i = 0; i + 3 < bytes.length; i += 4) {
      this.words.push(((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0);
    }
  }
  pull(bits: number): number | null {
    if (this.wordIdx >= this.words.length) return null;
    let value = 0;
    let remaining = bits;
    while (remaining > 0) {
      if (this.wordIdx >= this.words.length) return null;
      const avail = 32 - this.bitPos;
      const take = Math.min(remaining, avail);
      const word = this.words[this.wordIdx];
      const shift = avail - take;
      const part = (word >>> shift) & ((1 << take) - 1);
      value = value * Math.pow(2, take) + part;
      remaining -= take;
      this.bitPos += take;
      if (this.bitPos >= 32) { this.bitPos = 0; this.wordIdx++; }
    }
    return value;
  }
}

export function decodeBinaryActions(base64: string): DecodedAction[] {
  const reader = new BitReader(base64);
  const actions: DecodedAction[] = [];
  let prevTs = 0;
  let wrapCount = 0;
  while (true) {
    const rawTs = reader.pull(12);
    if (rawTs === null || rawTs === 4095) break;
    if (rawTs < prevTs) wrapCount++;
    prevTs = rawTs;
    const timestamp = 4094 * wrapCount + rawTs;
    const code = reader.pull(4);
    if (code === null) break;
    const data: number[] = [];
    let auxCode: number | undefined;
    if (code === ACTION.GARBAGE_ADD) {
      data.push(reader.pull(5) ?? 0, reader.pull(4) ?? 0);
    } else if (code === ACTION.REDBAR_SET) {
      data.push(reader.pull(5) ?? 0);
    } else if (code === ACTION.ARR_MOVE) {
      data.push(reader.pull(1) ?? 0);
    } else if (code === ACTION.AUX) {
      auxCode = reader.pull(4) ?? 0;
      if (auxCode === AUX.AFK) {
        const afk = reader.pull(16) ?? 0;
        data.push(afk);
      } else if (auxCode === AUX.BLOCK_SET) {
        data.push(reader.pull(1) ?? 0, reader.pull(4) ?? 0);
      } else if (auxCode === AUX.MOVE_TO) {
        const x = reader.pull(4) ?? 3; const y = reader.pull(5) ?? 12;
        data.push(x - 3, y - 12);
      } else if (auxCode === AUX.RANDOMIZER) {
        data.push(reader.pull(1) ?? 0, reader.pull(5) ?? 0);
      } else if (auxCode === AUX.MATRIX_MOD) {
        data.push(reader.pull(4) ?? 0, reader.pull(5) ?? 0);
      } else if (auxCode === AUX.WIDE_GARBAGE_ADD) {
        data.push(reader.pull(5) ?? 0, reader.pull(4) ?? 0, reader.pull(3) ?? 0, reader.pull(1) ?? 0);
      }
    }
    actions.push({ timestamp, code, data, auxCode });
  }
  return actions;
}

export function decodeJstrisReplay(json: JstrisReplayJson): { config: JstrisConfig; actions: DecodedAction[] } {
  return { config: json.c, actions: decodeBinaryActions(json.d) };
}

// ---------- Simulator ----------
interface SimPiece { id: number; x: number; y: number; rot: number; }

export function convertJstrisToV4(jstrisData: any, replayId: string): V4ReplayData {
  // 1. Normalize: raw replay code string, { encodedData }, or already-parsed JSON.
  let input: any = jstrisData;
  if (typeof input === 'string') input = { encodedData: input };
  if (input.encodedData) input = decodeReplayCode(String(input.encodedData));
  if (!input || !input.c || typeof input.d !== 'string') {
    throw new Error('Unsupported Jstris replay format: expected replay code or decoded {c, d} JSON');
  }
  const config: JstrisConfig = input.c;
  const version = Number(config.v ?? 3);
  if (version < 3) throw new Error(`Unsupported Jstris replay version ${version}`);

  const actions = decodeBinaryActions(input.d);
  const seedStr = String(config.seed ?? 'jstris');
  const rng = new Alea(seedStr);
  const randomizer = new JstrisRandomizer(() => rng.next(), Number(config.rnd ?? 0));
  const modeRaw = Number(config.m ?? 0);
  const pmode = (modeRaw >>> 16) || 1;
  const subMode = modeRaw & 0xffff;
  const sprintLines = ({ 1: 40, 2: 20, 3: 100, 4: 1000 } as Record<number, number>)[subMode] || 40;

  // Jstris 7-bag queue: 5 in queue + active piece.
  const bagQueue: number[] = [];
  const drawPiece = () => randomizer.next();
  const fillQueue = () => { while (bagQueue.length < 8) bagQueue.push(drawPiece()); };
  fillQueue();
  // Practice-mode start piece adjustment (avoid opening S/Z for sprint).
  if (pmode === 1 && bagQueue[0] >= 5) {
    if (bagQueue[1] < 5) { const t = bagQueue[0]; bagQueue[0] = bagQueue[1]; bagQueue[1] = t; }
    else { const t = bagQueue[0]; bagQueue[0] = bagQueue[2]; bagQueue[2] = t; }
  }

  const matrix: number[][] = Array.from({ length: 20 }, () => new Array(10).fill(0));
  const events: V4Event[] = [];
  const initialSequence = bagQueue.slice(0, 100).map(id => PIECE_NAMES[id]);

  const spawn = (id: number): SimPiece => ({ id, x: SPAWN_X[id], y: SPAWN_Y[id], rot: 0 });
  let active: SimPiece = spawn(bagQueue.shift() as number);
  let holdId: number | null = null;
  let canHold = true;
  let score = 0;
  let lines = 0;
  let level = 1;
  let combo = 0;
  const b2b = false;
  let holdDown = false;

  const shapeAt = (id: number, rot: number) => PIECE_SHAPES[id][((rot % 4) + 4) % 4];
  const collides = (piece: SimPiece): boolean => {
    const shape = shapeAt(piece.id, piece.rot);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      if (!shape[r][c]) continue;
      const y = piece.y + r; const x = piece.x + c;
      if (x < 0 || x >= 10 || y >= 20) return true;
      if (y >= 0 && matrix[y][x] !== 0) return true;
    }
    return false;
  };
  const ghostY = (piece: SimPiece): number => {
    let y = piece.y;
    while (!collides({ ...piece, y: y + 1 })) y++;
    return y;
  };
  const snapshot = () => matrix.map(row => [...row]);
  const pushInput = (timestamp: number, action: InputAction) => {
    const ev: V4InputEvent = { type: ReplayOpcode.INPUT, timestamp, action, success: true, position: { x: active.x, y: active.y }, rotation: active.rot };
    events.push(ev);
  };
  let lastKf = -10000;
  let lockCount = 0;
  const pushKeyframe = (timestamp: number, nextTypes: string[]) => {
    const kf: V4KeyframeEvent = {
      type: ReplayOpcode.KF, timestamp,
      board: snapshot(),
      nextPieces: nextTypes,
      holdPiece: holdId !== null ? PIECE_NAMES[holdId] : null,
      score, lines, level,
    };
    events.push(kf);
    lastKf = timestamp;
  };
  const spawnPiece = (timestamp: number) => {
    active = spawn(bagQueue.shift() as number);
    fillQueue();
    canHold = true;
    holdDown = false;
    const spawnEvent: V4SpawnEvent = { type: ReplayOpcode.SPAWN, timestamp, pieceType: PIECE_NAMES[active.id], x: active.x, y: active.y };
    events.push(spawnEvent);
  };

  // Initial spawn recorded at 0ms.
  events.push({ type: ReplayOpcode.SPAWN, timestamp: 0, pieceType: PIECE_NAMES[active.id], x: active.x, y: active.y } as V4SpawnEvent);
  pushKeyframe(0, bagQueue.slice(0, 6).map(id => PIECE_NAMES[id]));

  const lockPiece = (timestamp: number, usedHold: boolean) => {
    const shape = shapeAt(active.id, active.rot);
    const piece: SimPiece = { ...active, y: ghostY(active) };
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      if (!shape[r][c]) continue;
      const y = piece.y + r; const x = piece.x + c;
      if (y >= 0 && y < 20 && x >= 0 && x < 10) matrix[y][x] = active.id + 1;
    }
    // Line clears
    let cleared = 0;
    for (let r = 19; r >= 0; r--) {
      if (matrix[r].every(v => v !== 0)) {
        matrix.splice(r, 1);
        matrix.unshift(new Array(10).fill(0));
        cleared++;
        r++;
      }
    }
    lines += cleared;
    level = Math.floor(lines / 10) + 1;
    combo = cleared > 0 ? combo + 1 : 0;
    // Simple score approximation (Jstris guideline values).
    const base = [0, 100, 300, 500, 800, 1200][Math.min(cleared, 5)] || 0;
    score += base * level + (combo > 0 ? 50 * combo * level : 0);
    lockCount++;
    const lock: V4LockEvent = {
      type: ReplayOpcode.LOCK, timestamp,
      pieceType: PIECE_NAMES[active.id],
      x: piece.x, y: piece.y, rotation: active.rot,
      linesCleared: cleared, isTSpin: false, isMini: false,
      boardAfterLock: snapshot(),
      nextPieces: bagQueue.slice(0, 6).map(id => PIECE_NAMES[id]),
      holdPiece: holdId !== null ? PIECE_NAMES[holdId] : null,
      score, lines, level,
    };
    events.push(lock);
    if (timestamp - lastKf >= 10000) pushKeyframe(timestamp, bagQueue.slice(0, 6).map(id => PIECE_NAMES[id]));
    spawnPiece(timestamp);
  };

  const applyRotate = (dir: number): boolean => {
    const newRot = dir === 2 ? (active.rot + 2) % 4 : (active.rot + dir + 4) % 4;
    const table = active.id === 0 ? I_KICKS : active.id === 1 ? O_KICKS : JLSTZ_KICKS;
    const kicks = table[active.rot]?.[dir] || [[0, 0]];
    for (const [kx, ky] of kicks) {
      const test = { ...active, x: active.x + kx, y: active.y - ky, rot: newRot };
      if (!collides(test)) { active = test; return true; }
    }
    return false;
  };

  for (const act of actions) {
    const ts = act.timestamp;
    switch (act.code) {
      case ACTION.MOVE_LEFT:
        pushInput(ts, InputAction.MOVE_LEFT);
        if (!collides({ ...active, x: active.x - 1 })) active.x--;
        break;
      case ACTION.MOVE_RIGHT:
        pushInput(ts, InputAction.MOVE_RIGHT);
        if (!collides({ ...active, x: active.x + 1 })) active.x++;
        break;
      case ACTION.DAS_LEFT:
        pushInput(ts, InputAction.MOVE_LEFT);
        while (!collides({ ...active, x: active.x - 1 })) active.x--;
        break;
      case ACTION.DAS_RIGHT:
        pushInput(ts, InputAction.MOVE_RIGHT);
        while (!collides({ ...active, x: active.x + 1 })) active.x++;
        break;
      case ACTION.ARR_MOVE:
        if (act.data[0] === 0) { pushInput(ts, InputAction.MOVE_LEFT); if (!collides({ ...active, x: active.x - 1 })) active.x--; }
        else { pushInput(ts, InputAction.MOVE_RIGHT); if (!collides({ ...active, x: active.x + 1 })) active.x++; }
        break;
      case ACTION.ROTATE_LEFT:
        pushInput(ts, InputAction.ROTATE_CCW);
        applyRotate(-1);
        break;
      case ACTION.ROTATE_RIGHT:
        pushInput(ts, InputAction.ROTATE_CW);
        applyRotate(1);
        break;
      case ACTION.ROTATE_180:
        pushInput(ts, InputAction.ROTATE_180);
        applyRotate(2);
        break;
      case ACTION.HARD_DROP:
        pushInput(ts, InputAction.HARD_DROP);
        lockPiece(ts, false);
        break;
      case ACTION.SOFT_DROP_BEGIN_END:
        holdDown = !holdDown;
        break;
      case ACTION.GRAVITY_STEP:
        if (!collides({ ...active, y: active.y + 1 })) active.y++;
        break;
      case ACTION.HOLD_BLOCK:
        if (canHold) {
          pushInput(ts, InputAction.HOLD);
          if (holdId === null) { holdId = active.id; spawnPiece(ts); }
          else { const tmp = holdId; holdId = active.id; active = spawn(tmp); fillQueue(); }
          canHold = false;
        }
        break;
      case ACTION.GARBAGE_ADD:
      case ACTION.SGARBAGE_ADD: {
        const n = Math.max(0, act.data[0] ?? 0);
        const hole = act.data[1] ?? 0;
        for (let i = 0; i < n; i++) {
          matrix.shift();
          const row = new Array(10).fill(8);
          row[hole % 10] = 0;
          matrix.push(row);
        }
        if (collides(active)) active.y--;
        break;
      }
      case ACTION.AUX:
        if (act.auxCode === AUX.MOVE_TO && act.data.length >= 2) {
          active.x = act.data[0]; active.y = act.data[1];
        }
        break;
      default:
        break;
    }
  }

  const duration = Math.max(1, Number(config.gameEnd && config.gameStart ? config.gameEnd - config.gameStart : 0) || actions[actions.length - 1]?.timestamp || 1000);
  events.push({ type: ReplayOpcode.END, timestamp: duration, reason: 'complete' });
  pushKeyframe(duration, bagQueue.slice(0, 6).map(id => PIECE_NAMES[id]));

  const lockEvents = events.filter(e => e.type === ReplayOpcode.LOCK).length;
  const kfEvents = events.filter(e => e.type === ReplayOpcode.KF).length;
  const pps = duration > 0 ? lockEvents / (duration / 1000) : 0;

  return {
    version: '4.0',
    metadata: {
      userId: 'jstris-import',
      username: 'Jstris Player',
      gameMode: pmode === 1 ? 'sprint40' : pmode === 5 ? 'timeAttack2' : 'jstris-import',
      seed: seedStr,
      initialPieceSequence: initialSequence,
      recordedAt: new Date().toISOString(),
      settings: { das: Number(config.das ?? 83), arr: Number(config.arr ?? 0), sdf: 20 },
    },
    events,
    stats: {
      finalScore: score,
      finalLines: lines,
      finalLevel: level,
      duration,
      pps,
      apm: 0,
      lockCount: lockEvents,
      keyframeCount: kfEvents,
    },
    checksum: '',
  };
}

/** Decode a Jstris replay code (LZ-string URI encoded) or raw JSON string. */
export function decodeReplayCode(input: string): any {
  const cleaned = input.trim();
  let raw = cleaned;
  if (!cleaned.startsWith('{')) {
    const decompressed = LZString.decompressFromEncodedURIComponent(cleaned);
    if (!decompressed) throw new Error('Failed to decompress Jstris replay code (LZ-string)');
    raw = decompressed;
  }
  let parsed = JSON.parse(raw);
  if (typeof parsed === 'string') parsed = JSON.parse(LZString.decompressFromEncodedURIComponent(parsed) || parsed);
  return parsed;
}

/** Legacy helper kept for API compatibility. */
export function decodeJstrisData(compressedData: string): any {
  try { return decodeReplayCode(compressedData); } catch { return null; }
}

/** Jstris uses Alea + 7-bag; generate a sequence from the replay seed. */
export function generateJstrisPieceSequence(seed: number, length: number): string[] {
  const rng = new Alea(String(seed));
  const randomizer = new JstrisRandomizer(() => rng.next(), 0);
  const out: string[] = [];
  for (let i = 0; i < length; i++) out.push(PIECE_NAMES[randomizer.next()]);
  return out;
}