import type { BattleDifficulty, BattleFormat } from './formats';

export interface ArenaEvent {
  id: BattleFormat;
  cup: string;
  title: string;
  summary: string;
  tag: string;
  opponent: 'ai' | 'human';
  featured?: boolean;
}

export const arenaEvents: ArenaEvent[] = [
  {
    id: 'duel',
    cup: '城墙杯',
    title: '攻防对决',
    summary: '同一序列，消行互攻，三局两胜。',
    tag: '主打赛事',
    opponent: 'ai',
    featured: true,
  },
  {
    id: 'daily',
    cup: '今日挑战',
    title: '40 行同题竞速',
    summary: '当天固定序列，反复冲击本机最好成绩。',
    tag: '每日一题',
    opponent: 'ai',
    featured: true,
  },
  {
    id: 'tide',
    cup: '潮汐杯',
    title: '潮汐生存',
    summary: '垃圾定时上涨，边消边攻，看谁撑得更久。',
    tag: '生存赛',
    opponent: 'ai',
  },
  {
    id: 'combo',
    cup: '连击杯',
    title: '连击风暴',
    summary: '60 秒内比最高连击，适合练连续消行。',
    tag: '技巧赛',
    opponent: 'ai',
  },
  {
    id: 'sprint',
    cup: '闪电杯',
    title: '竞速对决',
    summary: '关闭攻击，先消满 20 行者获胜。',
    tag: '速度赛',
    opponent: 'ai',
  },
  {
    id: 'score',
    cup: '积分杯',
    title: '限时积分',
    summary: '90 秒比分数，稳扎稳打或冒险抢分。',
    tag: '积分赛',
    opponent: 'ai',
  },
  {
    id: 'tour',
    cup: '巡回杯',
    title: '三项巡回',
    summary: '攻防、竞速、限时连战，先胜两场夺冠。',
    tag: '系列赛',
    opponent: 'ai',
  },
  {
    id: 'ladder',
    cup: '晋级杯',
    title: '四关晋级',
    summary: '从简单打到专家，中途失败即止。',
    tag: '闯关赛',
    opponent: 'ai',
  },
  {
    id: 'local',
    cup: '同机杯',
    title: '同机双人',
    summary: '两人一台设备，左右分键，立刻开打。',
    tag: '面对面对决',
    opponent: 'human',
  },
];

export const difficultyOptions: { id: BattleDifficulty; label: string }[] = [
  { id: 'easy', label: '简单' },
  { id: 'medium', label: '普通' },
  { id: 'hard', label: '困难' },
  { id: 'expert', label: '专家' },
];
