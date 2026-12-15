# Block Battle Arena — 上线清单 (Release Checklist)

本清单覆盖从仓库状态到公开上线的全部检查项。每项完成后打勾。

## 1. 本地质量门槛（已配置进 CI）

- [x] `npm ci` 可用（package-lock.json 已重新生成并同步，`bun.lock`/`bun.lockb` 已删除）
- [x] `npm run typecheck` 通过（0 errors）
- [x] `npm run lint` 通过（0 errors；287 warnings 为历史遗留 `any`/依赖数组，不阻断）
- [x] `npm run test` 通过（77 tests）
- [x] `npm run build` 成功，且已做 vendor 拆包（react/ui/charts/supabase 独立 chunk）
- [ ] CI 在 GitHub 上跑绿（`.github/workflows/ci.yml`：npm ci → typecheck → lint → test → build，全部阻断）

## 2. Supabase 数据库迁移

按顺序执行下列迁移（`supabase db push` 或 SQL 编辑器）：

- [x] `20261108090000_fix_handle_new_user_unique_username.sql`（用户名唯一）
- [x] `20261109140000_add_updated_at_to_battle_rooms.sql`
- [ ] `20261215120000_replay_verification.sql`（`is_verified`/`verified_at`、客户端不能自证、排行榜只读已验证记录、扩展 game_mode 白名单）
- [ ] `20261215130000_replay_sharing.sql`（公开分享 `is_public`/`share_token`、删除/更新 RLS、完整性触发器）
- [ ] 验证 `league_seasons` 存在 active 赛季（排位匹配依赖；迁移 20260114 会自动播种）
- [ ] 验证 `ranked_matches`/`match_games`/`league_rankings` 表结构与 Glicko-2 字段（rating_deviation/volatility/provisional）

## 3. Edge Functions 部署

- [ ] `battle-websocket`（JWT 鉴权 + 对战状态机 + ranked 结算 + Glicko-2）
- [ ] `ranked-matchmaking`（排位队列/匹配/建房）
- [ ] `save-replay`（回放校验 → service-role 写库 → is_verified）
- [ ] `stripe-webhook`（订阅状态服务端权威同步）
- [ ] `create-checkout`（metadata 带 user_id）
- [ ] `validate-replay` / `fetch-jstris-replay` / `auth-rate-limit` / `bot-controller` / `check-subscription` / `customer-portal` / `keep-alive` / `send-password-reset` / `update-league-ranking` 正常

## 4. 密钥与环境变量

- [ ] Supabase Edge Secrets：`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`
- [ ] Stripe Dashboard 配置 webhook 指向 `https://<project>.supabase.co/functions/v1/stripe-webhook`（事件：checkout.session.completed / customer.subscription.* ）
- [ ] Vercel 环境变量：`VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`（或 `VITE_SUPABASE_PUBLISHABLE_KEY`）、`VITE_POSTHOG_KEY`、`VITE_SENTRY_DSN`
- [ ] `.env` 已从 git 追踪中移除（已完成）；确认历史上无未轮换的泄露密钥
- [ ] PostHog / Sentry 填了 key（为空时自动降级为 no-op，不影响功能）

## 5. 功能验收（对每个用例用 2 个账号 + 1 个游客）

| # | 用例 | 步骤 | 预期 | 完成 |
|---|---|---|---|---|
| 1 | 注册/登录 | 新邮箱注册 → 登出 → 登录 | 会话一致，无幽灵会话 | |
| 2 | 游客试玩 | 首页游客登录 → 单人模式 | 可玩，无 WS（按设计禁用对战） | |
| 3 | 单人模式 | Sprint 40L 一局 | 撤销/重做可用，移动端触控可用，对局计入 Profile | |
| 4 | 排位匹配 | 2 账号同排 | 真实匹配成功，同 seed 开局，三胜制结束，Glicko-2 分数变化写入 | |
| 5 | 自定义房 | 建房（改重力/hold/时限/垃圾倍率） | 设置实际生效，双方一致 | |
| 6 | 混战 8 人 | 8 账号同房 | 全部可见，淘汰顺序正确，剩 1 人判胜 | |
| 7 | 组队战 | 2v2/3v3/4v4 | 队伍分配正确，团队攻击生效，全灭判负 | |
| 8 | 观战 | 房间满员后观战 | 观战画面正常，人数统计正确 | |
| 9 | 断线重连 | 断网 10 秒恢复 | 60 秒宽限内可恢复，不误判负 | |
| 10 | 回放录制/播放 | 完成一局 → 回放 | 方块序列一致，checksum 通过，校验保存为 verified | |
| 11 | 回放公开分享 | 点击 Globe 分享 | 得到 `/replay/<share_token>` 链接，无登录可看 | |
| 12 | Jstris 导入 | 粘贴 Jstris replay code | 解析为 V4 并可播放 | |
| 13 | 排行榜 | 只显示 verified 成绩 | 篡改分数的行无法上榜 | |
| 14 | 支付 | Stripe test 卡订阅 → webhook | 订阅状态在 App 内同步；收入页显示真实数据 | |
| 15 | 管理后台 | 管理员登录 | 用户管理/日志/收入/广告/资源/反馈可用；非管理员被拒 | |
| 16 | 移动端 | iOS/Android 浏览器 | 触控可用，无布局溢出 | |

## 6. 合规与发布

- [ ] 移除/替换任何未授权音频（已删除 WotLK placeholder）
- [ ] 产品名/元数据不含 Tetris 商标
- [ ] 年龄门槛 13+；COPPA/GDPR-K 处理在面向更小用户前完成
- [ ] robots.txt / `X-Robots-Tag` 在 beta 期间保持 noindex；上线时放开
- [ ] 域名 `blockbattle.gg` 绑定 + HTTPS + 安全头（vercel.json 已含）
- [ ] Sentry / PostHog 事件流可观察（任意 console 错误应产生 Sentry 事件）

## 7. 监控指标（上线后第一周）

- 匹配成功率（房间创建 → 对局开始）
- 实时消息延迟（聊天与状态同步）
- 每 10 局断线次数
- 首次打开到第一手操作的平均时间
- Sentry 错误量与 console 错误量