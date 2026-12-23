import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, ChevronRight, Gamepad2, History, Monitor, RotateCw, Trophy, UserRound, Users } from 'lucide-react';
import { Brand, EventArt, TrophyScene } from './Artwork';
import { events, games, formatNames, schedule, stagePoints, verdict, type EventId, type Format } from './engine';
import { readHistory, saveResult, type Result } from './history';
import Playfield from './Playfield';
import './arena.css';

type Screen = 'home' | 'guide' | 'history' | 'ready' | 'play' | 'result' | 'exit';

function ScoreRows({ event, format, scores }: Pick<Result, 'event' | 'format' | 'scores'>) {
  return <div className="arena-scores">
    {schedule(event, format).map((id, i) => (
      <div className="arena-row" key={i}>
        <span>{format === 'duel' ? `玩家 ${i + 1}` : games[id].name}</span>
        {scores[i] === undefined ? <span>待出场</span> : <strong>{scores[i]} 分
          {format === 'tour' && ` · ${stagePoints(id, scores[i])} 积分`}
        </strong>}
      </div>
    ))}
  </div>;
}

function Lobby({ start, guide, results }: {
  start: (event: EventId, format: Format) => void;
  guide: () => void;
  results: Result[];
}) {
  return <>
    <section className="arena-hero">
      <TrophyScene/>
      <div className="arena-copy">
        <div className="arena-eyebrow"><Trophy size={16}/> 全能挑战 <span/> ARCADE CUP</div>
        <h1>三项巡回赛</h1>
        <p>追闪电、采晶石、拼矩阵。连闯三关，冲击 300 积分！</p>
        <div className="arena-actions">
          <button className="arena-btn primary" onClick={() => start('bolt', 'tour')}>参加巡回赛 <ArrowRight size={19}/></button>
          <button className="arena-btn secondary" onClick={guide}><BookOpen size={17}/>玩法指南</button>
        </div>
      </div>
    </section>
    <div className="arena-row arena-section">
      <h2><span className="arena-bars"/>单项竞技</h2>
      <span><UserRound size={15}/>单人挑战<i/> <Users size={16}/>同机对决</span>
    </div>
    <div className="arena-cards">
      {events.map((id, i) => {
        const game = games[id];
        const scores = results.filter(r => r.format === 'solo' && r.event === id).map(r => r.scores[0]);
        return <button key={id} className={`arena-card arena-${id}`} onClick={() => start(id, 'solo')}>
          <div className="arena-card-head">
            <div>
              <small>0{i + 1} / {game.skill}</small>
              <h3>{game.name}</h3>
              <span>{game.limit}</span>
            </div>
            <EventArt event={id}/>
          </div>
          <p>{game.intro}</p>
          <div className="arena-row">
            <span>{scores.length ? `近期单人最佳 ${Math.max(...scores)} 分` : '暂无单人战绩'}</span>
            <strong>去挑战 <ChevronRight size={17}/></strong>
          </div>
        </button>;
      })}
    </div>
    <footer className="arena-row">
      <span><Monitor size={15}/>免登录 · 战绩仅保存在本浏览器</span>
      <span>13+ &nbsp; 适度游戏，注意休息</span>
    </footer>
  </>;
}

export default function Arena({ classicAvailable }: { classicAvailable: boolean }) {
  const [screen, setScreen] = useState<Screen>('home');
  const [history, setHistory] = useState(readHistory);
  const [event, setEvent] = useState<EventId>('bolt');
  const [format, setFormat] = useState<Format>('solo');
  const [scores, setScores] = useState<number[]>([]);
  const [reason, setReason] = useState('');
  const seed = useRef(0);
  const main = useRef<HTMLElement>(null);
  const order = schedule(event, format);
  const current = order[scores.length] ?? event;
  const active = screen === 'play' || screen === 'exit' || (screen === 'ready' && scores.length > 0);
  const label = format === 'duel' ? `同机对决 · 玩家 ${scores.length + 1}`
    : format === 'tour' ? `三项巡回赛 · 第 ${scores.length + 1} / 3 站` : '单人挑战';

  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }, [screen]);

  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);

  function start(id: EventId, mode: Format) {
    setEvent(id);
    setFormat(mode);
    setScores([]);
    setReason('');
    seed.current = Math.floor(Math.random() * 2 ** 32);
    setScreen('ready');
  }

  function finish(score: number, end: string) {
    const final = [...scores, score];
    setScores(final);
    setReason(end);
    if (final.length < order.length) {
      setScreen('ready');
      return;
    }
    const date = Date.now();
    const result = { id: `${date}-${seed.current}`, date, event, format, scores: final };
    setHistory(saveResult(history, result));
    setScreen('result');
  }

  const home = () => setScreen('home');
  const back = <button className="arena-back" onClick={active ? () => setScreen('exit') : home}>
    <ArrowLeft size={16}/>{active ? '退出比赛' : '返回大厅'}
  </button>;

  return <div className="arena">
    <header>
      <div className="arena-wrap">
        <div className="arena-brand"><Brand/>方块竞技场</div>
        {!active && <>
          <nav aria-label="主导航">
            <button aria-current={screen === 'home' ? 'page' : undefined} onClick={home}><Gamepad2 size={18}/>赛事大厅</button>
            <button aria-current={screen === 'history' ? 'page' : undefined} onClick={() => setScreen('history')}><History size={17}/>本机战绩</button>
          </nav>
          {classicAvailable ? <a className="arena-classic" href="/classic">经典大厅 <ArrowUpRight size={16}/></a>
            : <span className="arena-local"><Monitor size={16}/>本机模式</span>}
        </>}
        {active && <span className="arena-local">本机比赛中</span>}
      </div>
    </header>
    <main className="arena-wrap" tabIndex={-1} ref={main}>
      {history.warning && !active && <p className="arena-warning" role="status">{history.warning}</p>}
      {screen === 'home' && <Lobby start={start} guide={() => setScreen('guide')} results={history.results}/>}
      {screen === 'guide' && <section className="arena-page">
        {back}
        <h1>玩法指南</h1>
        <div className="arena-box">
          <h2>第一次玩？从单项开始</h2>
          <p>点选项目，选择单人挑战，或与朋友在同一设备轮流比高分。直接点按棋盘，也可用方向键移动焦点、空格或回车操作。按 Esc 或切到后台会暂停。</p>
          {events.map(id => <div key={id} className={`arena-rule arena-${id}`}>
            <h3>{games[id].name} · {games[id].limit}</h3>
            <p>{games[id].rule}</p>
            <button className="arena-back" onClick={() => start(id, 'solo')}>挑战这一项 <ArrowRight size={16}/></button>
          </div>)}
          <h3>三项巡回赛</h3>
          <p>单人依次挑战三项，每站按得分占目标分的百分比折算积分，向下取整，单站封顶 100。完成全程才保存战绩。</p>
          <button className="arena-btn primary" onClick={() => start('bolt', 'tour')}>参加巡回赛</button>
        </div>
      </section>}
      {screen === 'history' && <section className="arena-page">
        {back}
        <h1>本机战绩</h1>
        <p>仅保留此浏览器最近 30 场完整比赛，清除网站数据后不可恢复。</p>
        {history.results.length === 0 && <div className="arena-box">
          <h2>还没有完整战绩</h2>
          <p>用 30 秒试试你的反应速度。</p>
          <button className="arena-btn primary" onClick={() => start('bolt', 'solo')}>挑战闪电追逐</button>
        </div>}
        {history.results.map(r => <div key={r.id} className="arena-box">
          <small>{new Date(r.date).toLocaleString('zh-CN')} · {formatNames[r.format]}</small>
          <h2>{r.format !== 'tour' && `${games[r.event].name} · `}{verdict(r.format, r.scores)}</h2>
          {r.format !== 'solo' && <ScoreRows {...r}/>}
          <button className="arena-back" onClick={() => start(r.event, r.format)}><RotateCw size={16}/>再赛一场</button>
        </div>)}
      </section>}
      {screen === 'ready' && <section className={`arena-page arena-${current}`}>
        {back}
        <div className="arena-box">
          <div className="arena-row">
            <div><small>{label}</small><h1>{games[current].name}</h1></div>
            <EventArt event={current}/>
          </div>
          {scores.length === 0 && format !== 'tour' && <div className="arena-options">
            <button aria-pressed={format === 'solo'} onClick={() => setFormat('solo')}><UserRound size={17}/>单人挑战</button>
            <button aria-pressed={format === 'duel'} onClick={() => setFormat('duel')}><Users size={17}/>同机对决</button>
          </div>}
          {scores.length > 0 && <>
            <p>上一局：{reason} · {scores[scores.length - 1]} 分</p>
            <ScoreRows event={event} format={format} scores={scores}/>
          </>}
          {format === 'duel' && <p>{scores.length ? '请将设备交给玩家 2，准备好后再开始。' : '两位玩家在同一台设备轮流挑战相同开局与序列，分高者获胜，同分则平局。'}</p>}
          {format === 'tour' && <>
            <p>单人依次完成闪电追逐、晶簇开采与矩阵拼装。每站按达标百分比向下取整，最多 100 积分，总计 300 积分。</p>
            <strong>本站满分目标：{games[current].target} 分</strong>
          </>}
          <div className="arena-rule">
            <h3>比赛规则 · {games[current].limit}</h3>
            <p>{games[current].rule}</p>
          </div>
          {scores.length === 0 && <p className="arena-notice">开始即确认参赛者已满 13 岁。仅完整比赛计入本机战绩。</p>}
          <button className="arena-btn primary" onClick={() => setScreen('play')}>
            {format === 'duel' ? `玩家 ${scores.length + 1} 开始` : '开始比赛'} <ArrowRight size={18}/>
          </button>
        </div>
      </section>}
      {screen === 'exit' && <section className="arena-page arena-box">
        <h2>退出整场比赛？</h2>
        <p>当前成绩将被放弃，本场不计入战绩。</p>
        <button className="arena-btn primary" onClick={() => setScreen('ready')}>继续比赛</button>
        <button className="arena-btn secondary" onClick={home}>确认退出</button>
      </section>}
      {screen === 'play' && <Playfield event={current} seed={seed.current} label={label}
        tour={format === 'tour'} rival={format === 'duel' ? scores[0] : undefined} onExit={home} onFinish={finish}/>}
      {screen === 'result' && <section className="arena-page">
        <div className="arena-box">
          <Trophy size={42} color="#ffd35c"/>
          <small>{formatNames[format]} · {format === 'tour' ? '全程完赛' : games[event].name}</small>
          <h1>{verdict(format, scores)}</h1>
          {format === 'solo'
            ? <p>{scores[0] >= games[event].target ? '已达成单项挑战目标！' : `距离挑战目标 ${games[event].target} 分还差 ${games[event].target - scores[0]} 分`}</p>
            : <ScoreRows event={event} format={format} scores={scores}/>}
          <p>{reason} · {history.warning ? '战绩未保存' : '已记入本机战绩'}</p>
          <button className="arena-btn primary" onClick={() => start(event, format)}><RotateCw size={16}/>再赛一场</button>
          <button className="arena-btn secondary" onClick={home}>返回大厅</button>
        </div>
      </section>}
    </main>
  </div>;
}
