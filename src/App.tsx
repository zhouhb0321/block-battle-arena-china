import { Component, lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import Arena from './arena/Arena';

// Only the classic lobby, account callbacks and replay links require Supabase.
const ClassicApp = lazy(() => import('./ClassicApp'));
const configured = Boolean(import.meta.env.VITE_SUPABASE_URL &&
  (import.meta.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY));

function Unavailable() {
  return <div className="arena">
    <main className="arena-wrap"><section className="arena-page arena-box">
      <h1>经典大厅暂不可用</h1>
      <p>{configured ? '载入失败，请检查网络后刷新。' : '此版本未配置账号、房间和回放服务。'}你仍可以参加本机比赛。</p>
      <a className="arena-btn primary" href="/">返回赛事大厅</a>
    </section></main>
  </div>;
}

class ClassicBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Unavailable/> : this.props.children; }
}

function Entry() {
  const { pathname, search, hash, state } = useLocation();
  const query = new URLSearchParams(search);
  const classicLink = state?.requireAuth || ['room', 'code', 'error', 'token_hash'].some(key => query.has(key))
    || /(?:#|&)(?:access_token|error)=/.test(hash);
  if (pathname === '/' && !classicLink) return <Arena classicAvailable={configured}/>;
  if (!configured) return <Unavailable/>;
  return <ClassicBoundary>
    <Suspense fallback={<div className="arena grid place-items-center">正在载入经典大厅…</div>}>
      <ClassicApp/>
    </Suspense>
  </ClassicBoundary>;
}

export default function App() {
  return <BrowserRouter><Entry/></BrowserRouter>;
}
