# 方块竞技场 · Block Battle Arena

## 中文试玩入口

运行 `npm ci`、`npm run dev`，打开 http://localhost:8080/ 。本机赛事不需要账号、Supabase 配置或付费服务。

- **单人挑战**：选一项 → 阅读规则 → 开始比赛。闪电追逐限时 30 秒，晶簇开采限 12 步，矩阵拼装最多放 15 块。
- **同机对决**：在任一单项切换到「同机对决」，两人轮流使用同一设备。每人使用同样的初始局面和随机序列；高分胜，同分平局。
- **三项巡回赛**：点首页主按钮，按顺序完成三项。每站积分为 `min(100, floor(得分 × 100 / 目标分))`，目标依次为 800、800、600 分，总分上限 300。
- 点按棋盘或用 Tab 聚焦后使用方向键和空格键。Esc、失焦或切换标签会暂停；可从暂停页退出。结算后点「再赛一场」或从「本机战绩」重新参赛。

本机赛事只保留当前浏览器最近 30 场完整战绩（`block-battle:arena:v1`），未完赛进度刷新后不保留。存储不可用时退回内存，不上传账号、排名或回放；本地成绩可被篡改，不用于发奖或官方排名。`npm run test -- src/arena` 可单独验证规则与交互。

## 经典大厅

原有账号、单机练习、联机房间、排位和回放保留在 `/classic` 及原有深链接。需要单独配置并验收 Supabase、数据库策略与函数。未配置后端时仅开放本机赛事。公开运营前还需完成真机、年龄与隐私合规、素材授权、服务端计分和防作弊等验收，见 `docs/RELEASE_CHECKLIST.md`。

- Web: https://blockbattle.gg
- Stack: Vite + React 18 + TypeScript + Tailwind + shadcn/ui
- Backend: Supabase (Auth, Postgres + RLS, Edge Functions)
- Hosting: Vercel (static build)

## Local development

```bash
npm install
# Optional for /classic: configure Supabase URL + public key per .env.example
npm run dev            # http://localhost:8080
```

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Production build to `dist/` |
| `npm run preview` | Preview production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript check (blocking) |
| `npm run test` | Vitest (unit tests) |
| `npm run ci` | typecheck + lint + test + build (matches CI) |

## Code quality

- `npm run lint` reports 0 errors; remaining warnings are historical `any`
  annotations that are tracked but do not block CI.
- The bundle is code-split (route-level `lazy()` + vendor `manualChunks`), so
  the home screen only downloads the app + the vendors it needs.
- Feature-level docs live in `docs/` — see `RELEASE_CHECKLIST.md` before
  shipping and `BETA_TEST_PLAN.md` for the test matrix.

## Environment variables

See `.env.example`. Only `VITE_*` variables are exposed to the browser. Never put a Supabase service-role key or a payment secret in a `VITE_*` variable.

Payment secrets and webhooks live in Supabase Edge Function secrets (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`). The client only receives public tokens.

## Deployment

- Vercel project: `block-battle` (framework: Vite, output: `dist`)
- `vercel.json` provides SPA fallback and security headers
- Production domain: `blockbattle.gg`

## Realtime architecture (in progress)

Current: Supabase Edge Function WebSocket relay with a server-side match
state machine (waiting → countdown → playing → paused → round_over/finished).
Connections carry a JWT; the server derives `userId` from the token and
validates room membership before granting a socket. The server also issues the
shared piece seed for each round and computes match outcomes + Glicko-2 rating
updates (see `supabase/functions/battle-websocket/index.ts` and
`supabase/functions/ranked-matchmaking/index.ts`).

Target: region-aware rooms on Cloudflare Durable Objects, to remove the
single-instance in-memory room state limitation.

## Compliance notes

- Do not use the Tetris trademark in product name, metadata or marketing.
- Only ship audio you have licensed. The previous placeholder track was removed.
- Age gate is 13+. Add COPPA/GDPR-K handling before targeting younger users.

## License

Proprietary. All rights reserved.
