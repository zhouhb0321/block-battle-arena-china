export const battleFormats = ['duel', 'sprint', 'score', 'tour', 'tide', 'combo', 'local', 'ladder', 'daily'] as const;
export type BattleFormat = typeof battleFormats[number];
export type BattleLeg = Exclude<BattleFormat, 'tour' | 'ladder'>;
export type BattleDifficulty = 'easy' | 'medium' | 'hard' | 'expert';

export const ladderStages: BattleDifficulty[] = ['easy', 'medium', 'hard', 'expert'];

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
  tide: {
    name: '潮汐生存',
    rule: '双方同一序列。每 8 秒各升起 1 行垃圾，消行仍可攻击对手。坚持更久者获胜；90 秒仍未分胜负时，消行更多者获胜。',
    targetLines: 0,
    timeLimit: 90,
    garbage: true,
    winsNeeded: 1,
  },
  combo: {
    name: '连击风暴',
    rule: '双方同一序列，攻击关闭。60 秒内比最高连击；连击相同再比分数。一方提前顶死则立刻结算。',
    targetLines: 0,
    timeLimit: 60,
    garbage: false,
    winsNeeded: 1,
  },
  local: {
    name: '同机双人',
    rule: '两人共用一台设备。左侧用方向键，右侧用 J/L 移动、I 旋转、K 软降、H 硬降、O 暂存。规则与攻防对决相同，一局定胜负。',
    targetLines: 0,
    timeLimit: 0,
    garbage: true,
    winsNeeded: 1,
  },
  ladder: {
    name: '晋级挑战',
    rule: '连续挑战简单、普通、困难、专家四档本机陪练，每档一局攻防。输掉即止，全部击败即通关。',
    targetLines: 0,
    timeLimit: 0,
    garbage: true,
    winsNeeded: 4,
  },
  daily: {
    name: '今日挑战',
    rule: '当天使用固定方块序列，与普通陪练竞速 40 行。同一天可反复挑战，只保留本机最好成绩。',
    targetLines: 40,
    timeLimit: 0,
    garbage: false,
    winsNeeded: 1,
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
  combo?: number;
}

export function decideLeg(format: BattleLeg, player: SideSnapshot, opponent: SideSnapshot): 'player' | 'opponent' | 'draw' | null {
  const info = battleFormatInfo[format];
  if (format === 'sprint' || format === 'daily') {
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
  if (format === 'combo') {
    const timedOut = player.time >= info.timeLimit || opponent.time >= info.timeLimit;
    if (!timedOut && !player.gameOver && !opponent.gameOver) return null;
    const playerCombo = player.combo ?? 0;
    const opponentCombo = opponent.combo ?? 0;
    if (playerCombo !== opponentCombo) return playerCombo > opponentCombo ? 'player' : 'opponent';
    if (player.score === opponent.score) return 'draw';
    return player.score > opponent.score ? 'player' : 'opponent';
  }
  if (format === 'tide') {
    const timedOut = player.time >= info.timeLimit || opponent.time >= info.timeLimit;
    if (!player.gameOver && !opponent.gameOver && !timedOut) return null;
    if (player.gameOver && opponent.gameOver) {
      if (player.lines !== opponent.lines) return player.lines > opponent.lines ? 'player' : 'opponent';
      if (player.score !== opponent.score) return player.score > opponent.score ? 'player' : 'opponent';
      return 'draw';
    }
    if (player.gameOver) return 'opponent';
    if (opponent.gameOver) return 'player';
    if (player.lines !== opponent.lines) return player.lines > opponent.lines ? 'player' : 'opponent';
    if (player.score !== opponent.score) return player.score > opponent.score ? 'player' : 'opponent';
    return 'draw';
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

export function todayChallengeKey(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
