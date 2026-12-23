import { describe, expect, it } from 'vitest';
import { canPlace, createRound, events, play, schedule, tourPoints, verdict } from './engine';

describe('赛事规则', () => {
  it('闪电不原地重现，连击封顶，失误归零且不会倒扣到负分', () => {
    let r = createRound('bolt', 456);
    expect(play(r, r.board.indexOf(0)).score).toBe(0);
    for (let i = 0; i < 7; i++) {
      const target = r.board.indexOf(1);
      const next = play(r, target);
      expect(next.board.indexOf(1)).not.toBe(target);
      expect(r.board[target]).toBe(1);
      r = next;
    }
    expect(r.score).toBe(110);
    r = play(r, r.board.indexOf(0));
    expect(r.score).toBe(105);
    expect(play(r, r.board.indexOf(1)).score).toBe(115);
  });

  it('晶石只算四向相邻，消除后上方下落，孤立点不耗步', () => {
    const r = createRound('gem', 3);
    r.board.fill(4);
    r.board[4] = r.board[5] = r.board[9] = 1;
    r.board[0] = 2;
    expect(play(r, 5).turns).toBe(0);
    expect(play(r, 9).score).toBe(4);
    r.board[4] = 3;
    r.board[14] = 1;
    expect(play(r, 9).board[14]).toBe(3);
  });

  it('不同种子下能完成全部 12 步且不会重复结算', () => {
    for (let i = 0; i < 100; i++) {
      let r = createRound('gem', i);
      for (let step = 0; step < 12; step++) {
        const index = r.board.findIndex((value, j) => value === r.board[j + 5] || (j % 5 < 4 && value === r.board[j + 1]));
        r = play(r, index);
      }
      expect(r.turns).toBe(12);
      expect(r.end).toBe('步数用完');
      expect(play(r, 0)).toBe(r);
    }
  });

  it('拼块不能绕行或叠放，交叉行列同时消除，计分包含多线奖励', () => {
    const r = createRound('grid', 10);
    expect(canPlace(r, 4)).toBe(false);
    expect(play(r, 4).turns).toBe(0);
    for (const i of [2, 3, 4, 5, 10, 15, 20]) r.board[i] = 1;
    expect(canPlace(r, 2)).toBe(false);
    const next = play(r, 0);
    expect(next.score).toBe(210);
    expect(next.board.every(v => !v)).toBe(true);
    expect(next.piece).toEqual(r.next);
  });

  it('拼块无法放置时结束，非法输入不改变状态', () => {
    const r = createRound('grid', 0);
    r.board = r.board.map((_, i) => i % 2);
    r.piece = [0];
    r.next = [0, 1];
    expect(play(r, -1)).toBe(r);
    expect(play(r, 25)).toBe(r);
    expect(play(r, 0).end).toBe('没有可用位置');
    expect(play({ ...r, turns: 14 }, 0).end).toBe('拼块用完');
  });

  it('同一设备的双方序列一致；单人、胜负、平局与巡回赛积分独立结算', () => {
    for (const event of events) {
      const [one, two] = schedule(event, 'duel').map(id => createRound(id, 37));
      expect(play(one, 0)).toEqual(play(two, 0));
    }
    expect(verdict('solo', [100])).toBe('100 分');
    expect(verdict('duel', [10, 10])).toBe('平局');
    expect(verdict('duel', [10, 0])).toBe('玩家 1 获胜');
    expect(verdict('duel', [10, 20])).toBe('玩家 2 获胜');
    expect(schedule('bolt', 'tour')).toEqual(events);
    expect(tourPoints([801, 399, 300])).toBe(199);
    expect(tourPoints([1000, 1100, 1200])).toBe(300);
  });
});
