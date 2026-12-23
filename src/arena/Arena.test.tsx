import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Arena from './Arena';
import { duration } from './engine';
import { historyKey, readHistory, saveResult, type Result } from './history';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  // Node's built-in storage can shadow jsdom's Storage in some Vitest versions.
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const show = () => render(<Arena classicAvailable={false}/>);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('本机比赛流程', () => {
  it('未配置后端可以进入首页，旧链接有可返回的降级提示', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    const { default: App } = await import('../App');
    render(<App/>);
    expect(screen.getByText('三项巡回赛')).toBeInTheDocument();
    expect(screen.getByText('本机模式')).toBeInTheDocument();
    cleanup();
    window.history.replaceState(null, '', '/?room=123456');
    render(<App/>);
    expect(screen.getByRole('link', { name: '返回赛事大厅' })).toHaveAttribute('href', '/');
    window.history.replaceState(null, '', '/');
  });

  it('指南进入单项，失焦暂停、继续计时、结算、刷新后查战绩并再参赛', () => {
    show();
    click('玩法指南');
    fireEvent.click(screen.getAllByText('挑战这一项')[0]);
    click('开始比赛');
    click(/列 闪电/);
    advance(12000);
    fireEvent(window, new Event('blur'));
    advance(45000);
    expect(screen.getByText('比赛已暂停')).toBeInTheDocument();
    click('继续比赛');
    advance(17900);
    expect(screen.getByText('0.1 秒')).toBeInTheDocument();
    advance(100);
    expect(screen.getByRole('heading', { name: '10 分' })).toBeInTheDocument();
    expect(readHistory().results).toHaveLength(1);
    cleanup();
    show();
    click('本机战绩');
    expect(screen.getByText('闪电追逐 · 10 分')).toBeInTheDocument();
    click('再赛一场');
    click('开始比赛');
    expect(screen.getByText('30.0 秒')).toBeInTheDocument();
  });

  it('同机对决只在第二人结束后记一次，换人使用相同开局', () => {
    show();
    click(/闪电追逐/);
    click('同机对决');
    click('玩家 1 开始');
    const first = screen.getByRole('button', { name: /列 闪电/ }).getAttribute('aria-label');
    click(/列 闪电/);
    advance(duration);
    expect(readHistory().results).toHaveLength(0);
    advance(duration);
    click('玩家 2 开始');
    expect(screen.getByRole('button', { name: /列 闪电/ })).toHaveAttribute('aria-label', first);
    advance(duration);
    expect(screen.getByText('玩家 1 获胜')).toBeInTheDocument();
    expect(readHistory().results.map(r => r.scores)).toEqual([[10, 0]]);
    click('再赛一场');
    click('玩家 1 开始');
    advance(duration);
    click('退出比赛');
    click('确认退出');
    expect(readHistory().results).toHaveLength(1);
  });

  it('巡回赛通过真实棋盘操作闯完三站，记录分项和总积分', () => {
    show();
    click('参加巡回赛');
    click('开始比赛');
    click(/列 闪电/);
    advance(duration);
    click('开始比赛');
    for (let step = 0; step < 12; step++) {
      const cells = within(screen.getByRole('group')).getAllByRole('button');
      const index = cells.findIndex((cell, i) =>
        cell.textContent === cells[i + 5]?.textContent ||
        (i % 5 !== 4 && cell.textContent === cells[i + 1]?.textContent));
      fireEvent.click(cells[index]);
    }
    expect(readHistory().results).toHaveLength(0);
    click('开始比赛');
    for (let i = 0; i < 15 && screen.queryByRole('group'); i++) {
      fireEvent.click(screen.getAllByRole('button', { name: /可放置/ })[0]);
    }
    const [result] = readHistory().results;
    expect(result.scores).toEqual([10, expect.any(Number), expect.any(Number)]);
    expect(result.scores.every(score => score > 0)).toBe(true);
    expect(screen.getByRole('heading', { name: /300 巡回积分/ })).toBeInTheDocument();
  });

  it('键盘可移动焦点，退出需确认且不写入未完成的成绩', () => {
    show();
    click(/矩阵拼装/);
    click('开始比赛');
    const cells = within(screen.getByRole('group')).getAllByRole('button');
    fireEvent.keyDown(cells[0], { key: 'ArrowDown' });
    expect(cells[5]).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    click('退出比赛');
    click('确认退出');
    expect(localStorage.getItem(historyKey)).toBeNull();
  });
});

describe('本机战绩保护', () => {
  const result: Result = { id: 'a', event: 'gem', format: 'solo', scores: [10], date: 1 };
  it.each(['{', '[null]', JSON.stringify([{ ...result, format: 'duel' }])])('损坏记录不覆盖：%s', raw => {
    localStorage.setItem(historyKey, raw);
    const history = saveResult(readHistory(), result);
    expect(history.results).toEqual([result]);
    expect(history.warning).toContain('未改动');
    expect(localStorage.getItem(historyKey)).toBe(raw);
  });

  it('超额时保留当页连续两次成绩，重复结算去重，恢复后只存最近 30 场', () => {
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Error('quota'); });
    let history = saveResult(readHistory(), result);
    history = saveResult(history, { ...result, id: 'b', date: 2 });
    expect(history.warning).toContain('无法保存');
    expect(history.results).toHaveLength(2);
    write.mockRestore();
    history = saveResult(history, result);
    expect(readHistory().results).toHaveLength(2);
    for (let i = 3; i <= 35; i++) history = saveResult(history, { ...result, id: String(i), date: i });
    expect(readHistory().results).toHaveLength(30);
    expect(readHistory().results[29].id).toBe('6');
  });
});
