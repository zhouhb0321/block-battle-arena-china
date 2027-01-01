# 方块竞技场 · Block Battle Arena

落块对战项目。默认入口是原有大厅，不是独立小游戏。

## 本机试玩

```bash
npm ci
npm run dev
```

打开 http://localhost:8080/ 。

- 游客可直接开始 **攻防对决**、**竞速对决**、**限时积分对决**、**三项巡回**。对手是本机陪练，双方使用同一方块序列。
- 攻防对决使用现有消行攻击和垃圾行，三局两胜。
- 单机冲刺、限时、无尽、练习、设置和排行榜入口仍在。
- 联机房间、排位、组队、回放上传需要登录，并依赖已配置的 Supabase 与对战函数。本机试玩不代表这些线上能力已经验收。

本机成绩只存在当前浏览器会话和原有本地记录中，可被修改，不能作为正式排名或收费依据。

## 技术栈

- Web: https://blockbattle.gg
- Stack: Vite + React 18 + TypeScript + Tailwind + shadcn/ui
- Backend: Supabase (Auth, Postgres + RLS, Edge Functions)
- Hosting: Vercel (static build)

## Local development

```bash
npm install
cp .env.example .env   # 仅联机大厅需要填写 Supabase URL 与公开 key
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

## Environment variables

See `.env.example`. Only `VITE_*` variables are exposed to the browser. Never put a Supabase service-role key or a payment secret in a `VITE_*` variable.

## Compliance notes

- Do not use the Tetris trademark in product name, metadata or marketing.
- Only ship audio you have licensed.
- Age gate is 13+.

## License

Proprietary. All rights reserved.
