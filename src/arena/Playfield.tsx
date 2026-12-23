import { useEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { Pause, Play, Zap } from 'lucide-react';
import { canPlace, createRound, duration, games, play, size, stagePoints, type EventId, type Round } from './engine';

type Clock = { round: Round; paused: boolean; left: number; deadline: number };
type Action = { type: 'pause' | 'resume' | 'tick' | 'tap'; now: number; index?: number };

function advance(state: Clock, action: Action): Clock {
  if (state.round.end) return state;
  if (state.paused) {
    return action.type === 'resume'
      ? { ...state, paused: false, deadline: action.now + state.left }
      : state;
  }
  // Check on every input as well as on ticks: a throttled interval must not extend a round.
  const left = state.round.event === 'bolt' ? Math.max(0, state.deadline - action.now) : state.left;
  if (!left) return { ...state, left, round: { ...state.round, end: '时间到' } };
  if (action.type === 'pause') return { ...state, left, paused: true };
  if (action.type === 'tap') return { ...state, left, round: play(state.round, action.index) };
  return { ...state, left };
}

function Piece({ cells }: { cells: number[] }) {
  return <div className="arena-piece" aria-label={`形状：${cells.map(c => `${Math.floor(c / size) + 1}行${c % size + 1}列`).join('、')}`}>
    {Array.from({ length: 9 }, (_, i) => (
      <span key={i} className={cells.includes(Math.floor(i / 3) * size + i % 3) ? 'filled' : ''}>{i === 0 && '•'}</span>
    ))}
  </div>;
}

const marks = ['', '◆', '●', '▲', '✦'];

interface Props {
  event: EventId;
  seed: number;
  label: string;
  tour: boolean;
  rival?: number;
  onFinish: (score: number, reason: string) => void;
  onExit: () => void;
}

export default function Playfield({ event, seed, label, tour, rival, onFinish, onExit }: Props) {
  const [{ round, left, paused }, dispatch] = useReducer(advance, null, () => ({
    round: createRound(event, seed), left: duration, deadline: performance.now() + duration, paused: false,
  }));
  const [cursor, setCursor] = useState(-1);
  const [confirm, setConfirm] = useState(false);
  const finished = useRef(false);
  const board = useRef<HTMLDivElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const game = games[event];

  useEffect(() => {
    if (round.end && !finished.current) {
      finished.current = true;
      onFinish(round.score, round.end);
    }
  }, [round.end, round.score, onFinish]);

  useEffect(() => {
    if (paused) {
      resume.current?.focus();
      return;
    }
    const pause = () => dispatch({ type: 'pause', now: performance.now() });
    const onHide = () => { if (document.hidden) pause(); };
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') pause(); };
    const timer = event === 'bolt' ? window.setInterval(() => dispatch({ type: 'tick', now: performance.now() }), 100) : undefined;
    window.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', pause);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('blur', pause);
    };
  }, [event, paused]);

  function move(e: KeyboardEvent, i: number) {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -size, ArrowDown: size };
    if (!(e.key in offsets)) return;
    e.preventDefault();
    if ((e.key === 'ArrowLeft' && i % size === 0) || (e.key === 'ArrowRight' && i % size === size - 1)) return;
    board.current?.querySelectorAll('button')[i + offsets[e.key]]?.focus();
  }

  const preview = event === 'grid' && cursor >= 0 && canPlace(round, cursor);
  const remaining = event === 'bolt' ? `${(Math.ceil(left / 100) / 10).toFixed(1)} 秒`
    : event === 'gem' ? `${12 - round.turns} 步` : `${15 - round.turns} 块`;
  const target = rival === undefined ? game.target : rival + 1;

  return (
    <section className={`arena-match arena-${event}`}>
      <div className="arena-row">
        <div><small>{label}</small><h1>{game.name}</h1></div>
        {!paused && <button className="arena-btn secondary" onClick={() => dispatch({ type: 'pause', now: performance.now() })}><Pause size={16}/>暂停</button>}
      </div>
      {paused ? (
        <div className="arena-box">
          <h2>{confirm ? '退出整场比赛？' : '比赛已暂停'}</h2>
          <p>{confirm ? '退出将放弃本场全部成绩，不写入战绩。' : game.rule}</p>
          <button className="arena-btn primary" ref={resume} onClick={() => { setConfirm(false); dispatch({ type: 'resume', now: performance.now() }); }}>
            <Play size={16}/>继续比赛
          </button>
          <button className="arena-btn secondary" onClick={() => confirm ? onExit() : setConfirm(true)}>
            {confirm ? '确认退出' : '退出比赛'}
          </button>
        </div>
      ) : (
        <>
          <div className="arena-row arena-stats">
            <span>得分 <strong>{round.score}</strong></span>
            <span>剩余 <strong>{remaining}</strong></span>
          </div>
          <div className="arena-row arena-goal">
            <progress aria-label="目标进度" value={Math.min(target, round.score)} max={target}/>
            <span>{rival !== undefined ? `玩家 1：${rival} 分` : tour
              ? `本站 ${stagePoints(event, round.score)} / 100 积分` : `挑战目标 ${target} 分`}</span>
          </div>
          {event === 'grid' && <div className="arena-pieces">当前<Piece cells={round.piece}/>下一块<Piece cells={round.next}/></div>}
          <p className="arena-feedback" aria-live="polite">{round.message}</p>
          <div className="arena-board" ref={board} onMouseLeave={() => setCursor(-1)} role="group" aria-label="5 行 5 列比赛区">
            {round.board.map((v, i) => {
              const valid = event === 'grid' && canPlace(round, i);
              const mark = event === 'gem' ? marks[v] : event === 'bolt' && v ? '闪电' : v ? '已占用' : valid ? '可放置' : '空格';
              return <button key={i} aria-label={`${Math.floor(i / size) + 1} 行 ${i % size + 1} 列 ${mark}`}
                className={`tile-${v} ${valid ? 'available' : ''} ${preview && round.piece.includes(i - cursor) ? 'ghost' : ''}`}
                onMouseEnter={() => setCursor(i)} onFocus={() => setCursor(i)} onBlur={() => setCursor(-1)}
                onKeyDown={e => move(e, i)}
                onClick={() => dispatch({ type: 'tap', index: i, now: performance.now() })}>
                {event === 'gem' ? marks[v] : event === 'bolt' && v ? <Zap fill="currentColor"/> : null}
              </button>;
            })}
          </div>
          <p className="arena-hint">{game.rule}</p>
        </>
      )}
    </section>
  );
}
