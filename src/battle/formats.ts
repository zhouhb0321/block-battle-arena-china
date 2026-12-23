export const battleFormats = ['duel', 'sprint', 'score', 'tour'] as const;
export type BattleFormat = typeof battleFormats[number];
export type BattleLeg = Exclude<BattleFormat, 'tour'>;

export const battleFormatInfo = {
  duel: {
    name: '攻防对决',
    rule: '双方使用同一方块序列。消行产生攻击，先抵消己方待落垃圾，剩余行打到对手。无法生成新方块即负。三局两胜。',
    targetLines: 0,
    timeLimit: 0,
    garbage: true,
    winsNeeded: 2,
  },
  sprint: {
    name: '竞速对决',
    rule: '双方使用同一方块序列，攻击关闭。先消除 20 行者获胜；若同时顶死，消行更多者获胜。',
    targetLines: 20,
    timeLimit: 0,
    garbage: false,
    winsNeeded: 1,
  },
  score: {
    name: '限时积分对决',
    rule: '双方使用同一方块序列，攻击关闭。90 秒内分数更高者获胜；一方提前顶死则立刻结算。',
    targetLines: 0,
    timeLimit: 90,
    garbage: false,
    winsNeeded: 1,
  },
  tour: {
    name: '三项巡回',
    rule: '依次进行攻防、竞速、限时三项本机对局。每胜一项得 1 分，先得到 2 分即夺冠。',
    targetLines: 0,
    timeLimit: 0,
    garbage: true,
    winsNeeded: 2,
  },
} as const;

export const tourLegs: BattleLeg[] = ['duel', 'sprint', 'score'];

export function cancelAttack(pending: number, attack: number) {
  const incoming = Math.max(0, Math.floor(pending));
  const outgoing = Math.max(0, Math.floor(attack));
  const cancelled = Math.min(incoming, outgoing);
  return { pending: incoming - cancelled, send: outgoing - cancelled, cancelled };
}

export interface SideSnapshot {
  gameOver: boolean;
  lines: number;
  score: number;
  time: number;
}

export function decideLeg(format: BattleLeg, player: SideSnapshot, opponent: SideSnapshot): 'player' | 'opponent' | 'draw' | null {
  const info = battleFormatInfo[format];
  if (format === 'sprint') {
    const playerDone = player.lines >= info.targetLines;
    const opponentDone = opponent.lines >= info.targetLines;
    if (playerDone && !opponentDone) return 'player';
    if (opponentDone && !playerDone) return 'opponent';
    if (playerDone && opponentDone) return player.lines === opponent.lines ? 'draw' : player.lines > opponent.lines ? 'player' : 'opponent';
  }
  if (format === 'score') {
    const timedOut = player.time >= info.timeLimit || opponent.time >= info.timeLimit;
    if (!timedOut && !player.gameOver && !opponent.gameOver) return null;
    if (player.score === opponent.score) return 'draw';
    return player.score > opponent.score ? 'player' : 'opponent';
  }
  if (!player.gameOver && !opponent.gameOver) return null;
  if (player.gameOver && opponent.gameOver) {
    if (player.lines !== opponent.lines) return player.lines > opponent.lines ? 'player' : 'opponent';
    if (player.score !== opponent.score) return player.score > opponent.score ? 'player' : 'opponent';
    return 'draw';
  }
  return player.gameOver ? 'opponent' : 'player';
}

export function seriesOver(playerWins: number, opponentWins: number, winsNeeded: number) {
  return playerWins >= winsNeeded || opponentWins >= winsNeeded;
}
