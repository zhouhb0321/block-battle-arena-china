# Block Battle Arena

Global multiplayer block-puzzle platform: 1v1 duels, 8-player battle royale, team battles, custom rooms, replays and ranked seasons (real-time matchmaking + Glicko-2 ratings).

- Web: https://blockbattle.gg
- Stack: Vite + React 18 + TypeScript + Tailwind + shadcn/ui
- Backend: Supabase (Auth, Postgres + RLS, Edge Functions)
- Hosting: Vercel (static build)

## Local development

```bash
npm install
cp .env.example .env   # fill Supabase URL + anon key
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
