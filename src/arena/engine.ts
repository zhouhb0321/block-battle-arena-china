export const events = ['bolt', 'gem', 'grid'] as const;
export type EventId = typeof events[number];
export const formats = ['solo', 'duel', 'tour'] as const;
export type Format = typeof formats[number];
export const formatNames = { solo: '单人挑战', duel: '同机对决', tour: '三项巡回赛' };
export const size = 5;
export const duration = 30_000;
export const games = {
  bolt: {
    name: '闪电追逐', skill: '反应', limit: '30 秒', target: 800,
    intro: '紧追跳动的闪电，连击越长，得分越高。',
    rule: '点击发光的闪电。首击 10 分，每次连击多得 2 分，单次最高 20 分。点错扣 5 分（最低 0 分）并中断连击。',
    tip: '盯住亮格，连续命中有加成',
  },
  gem: {
    name: '晶簇开采', skill: '策略', limit: '12 步', target: 800,
    intro: '敲碎相连的同色晶簇，制造更大的连片。',
    rule: '点击上下左右相连的同色晶石，至少 2 颗。得分是颗数的平方，连采 5 颗得 25 分。上方晶石下落并补齐，孤立晶石不耗步。',
    tip: '点同色相邻的晶石，成片开采得分更高',
  },
  grid: {
    name: '矩阵拼装', skill: '空间', limit: '15 块', target: 600,
    intro: '预判下一块的位置，填满横排或竖列。',
    rule: '点击亮边空格，对准拼块左上角的圆点。每格 5 分，填满横排或竖列可消除。额外得分为 50 × 消除线数的平方，双线加 200 分。无处可放时提前结束。',
    tip: '点击带亮边的空格放置拼块',
  },
} as const;

// Each shape includes the origin, so a tap always lands on a filled cell.
const shapes = [[0], [0, 1], [0, 5], [0, 1, 2], [0, 5, 10], [0, 1, 5], [0, 1, 6], [0, 5, 6], [0, 1, 5, 6]];
export interface Round {
  event: EventId;
  board: number[];
  seed: number;
  score: number;
  turns: number;
  streak: number;
  piece: number[];
  next: number[];
  message: string;
  end: string;
}

// Advance only the new round snapshot. A duel replays the same stream for both players.
function draw(round: Round, range: number) {
  round.seed = (Math.imul(round.seed, 1664525) + 1013904223) >>> 0;
  return Math.floor(round.seed / 2 ** 32 * range);
}

function bolt(round: Round, previous: number) {
  const index = draw(round, previous < 0 ? size * size : size * size - 1);
  round.board.fill(0);
  round.board[previous >= 0 && index >= previous ? index + 1 : index] = 1;
}

function neighbors(i: number) {
  return [i - size, i + size, ...(i % size ? [i - 1] : []), ...(i % size < size - 1 ? [i + 1] : [])]
    .filter(j => j >= 0 && j < size * size);
}

function refill(round: Round) {
  const { board } = round;
  for (let x = 0; x < size; x++) {
    const column = board.filter((v, i) => i % size === x && v);
    for (let y = size - 1; y >= 0; y--) board[x + size * y] = column.pop() ?? draw(round, 4) + 1;
  }
  // A board without a legal cluster can never consume the remaining moves.
  if (!board.some((v, i) => neighbors(i).some(j => v === board[j]))) board[0] = board[1];
}

export function createRound(event: EventId, seed: number): Round {
  const round: Round = {
    event, seed, board: Array(size * size).fill(0), piece: [], next: [], score: 0,
    streak: 0, turns: 0, end: '', message: games[event].tip,
  };
  if (event === 'bolt') bolt(round, -1);
  if (event === 'gem') refill(round);
  if (event === 'grid') {
    round.piece = shapes[1];
    round.next = shapes[draw(round, shapes.length)];
  }
  return round;
}

export function canPlace(round: Round, index: number) {
  return round.piece.every(offset =>
    index % size + offset % size < size && round.board[index + offset] === 0);
}

function build(round: Round, index: number) {
  const { board, piece } = round;
  piece.forEach(offset => { board[index + offset] = round.turns % 4 + 1; });
  const cleared = new Set<number>();
  let lines = 0;
  for (let i = 0; i < size; i++) {
    const row = Array.from({ length: size }, (_, j) => i * size + j);
    const col = Array.from({ length: size }, (_, j) => j * size + i);
    for (const line of [row, col]) {
      if (line.every(cell => board[cell])) {
        lines++;
        line.forEach(cell => cleared.add(cell));
      }
    }
  }
  cleared.forEach(cell => { board[cell] = 0; });
  round.piece = round.next;
  round.next = shapes[draw(round, shapes.length)];
  round.turns++;
  if (round.turns === 15) round.end = '拼块用完';
  else if (!board.some((_, i) => canPlace(round, i))) round.end = '没有可用位置';
  const points = piece.length * 5 + 50 * lines ** 2;
  round.message = `${lines ? `消除 ${lines} 条线` : '拼装成功'}  +${points}`;
  round.score += points;
}

export function play(state: Round, index: number): Round {
  if (state.end || !Number.isInteger(index) || index < 0 || index >= state.board.length) return state;
  const round = { ...state, board: [...state.board] };
  const { board } = round;
  if (round.event === 'bolt') {
    if (!board[index]) {
      round.streak = 0;
      round.message = `失误  −${Math.min(5, round.score)} 分`;
      round.score = Math.max(0, round.score - 5);
      return round;
    }
    const points = Math.min(20, 10 + round.streak * 2);
    round.streak++;
    round.turns++;
    round.message = `${round.streak} 连击  +${points}`;
    round.score += points;
    bolt(round, index);
  } else if (round.event === 'gem') {
    const cluster = new Set([index]);
    for (const i of cluster) {
      for (const j of neighbors(i)) if (board[j] === board[index]) cluster.add(j);
    }
    if (cluster.size < 2) return { ...state, message: '需要至少 2 颗相邻的同色晶石' };
    cluster.forEach(i => { board[i] = 0; });
    refill(round);
    round.score += cluster.size ** 2;
    round.message = `开采 ${cluster.size} 颗  +${cluster.size ** 2}`;
    if (++round.turns === 12) round.end = '步数用完';
  } else {
    if (!canPlace(round, index)) return { ...state, message: '这里放不下，试试亮边空格' };
    build(round, index);
  }
  return round;
}

export function schedule(event: EventId, format: Format): readonly EventId[] {
  if (format === 'tour') return events;
  return format === 'duel' ? [event, event] : [event];
}

export function stagePoints(event: EventId, score: number) {
  return Math.min(100, Math.floor(score * 100 / games[event].target));
}

export function tourPoints(scores: number[]) {
  return scores.reduce((sum, score, i) => sum + stagePoints(events[i], score), 0);
}

export function verdict(format: Format, scores: number[]) {
  if (format === 'tour') return `${tourPoints(scores)} / 300 巡回积分`;
  if (format === 'solo') return `${scores[0]} 分`;
  return scores[0] === scores[1] ? '平局' : `玩家 ${scores[0] > scores[1] ? 1 : 2} 获胜`;
}
