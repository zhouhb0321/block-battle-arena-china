import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import {
  computePeriodEnd,
  deriveFriendLimit,
  escapeCsvCell,
  generateOrderNo,
} from '../_shared/billing.ts';
import {
  corsHeaders,
  HttpError,
  jsonResponse,
  readJsonBodyLimited,
  requireAdminPermission,
  writeAdminAuditLog,
} from '../_shared/security.ts';

const MANUAL_CHANNELS = new Set([
  'manual_wechat',
  'manual_alipay',
  'manual_bank',
  'comp',
]);

const VALID_TIERS = new Set(['basic', 'vip']);
const VALID_INTERVALS = new Set(['month', 'year', 'lifetime']);
const ACTIVE_SUB_STATUSES = new Set(['active', 'trialing', 'past_due']);

function isEffectiveActiveSub(sub: {
  subscribed?: boolean | null;
  status?: string | null;
  subscription_end?: string | null;
}): boolean {
  if (!sub.subscribed) return false;
  if (!ACTIVE_SUB_STATUSES.has(String(sub.status || 'active'))) return false;
  if (!sub.subscription_end) return true;
  return new Date(sub.subscription_end).getTime() > Date.now();
}

function addCurrencyAmount(map: Record<string, number>, currency: string, amountCents: number) {
  const key = (currency || 'USD').toUpperCase();
  map[key] = (map[key] ?? 0) + amountCents;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const body = (await readJsonBodyLimited(req, 512_000)) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';

    switch (action) {
      case 'overview': {
        const { serviceSupabase } = await requireAdminPermission(req, 'billing.read');

        const [ordersRes, subsRes, plansRes] = await Promise.all([
          serviceSupabase
            .from('billing_orders')
            .select('amount_cents, currency, status, channel, plan_code, paid_at, refunded_at, created_at'),
          serviceSupabase
            .from('subscribers')
            .select('id, subscribed, status, plan_code, source, subscription_tier, subscription_end, created_at'),
          serviceSupabase
            .from('membership_plans')
            .select('code, billing_interval, price_cents, currency'),
        ]);

        if (ordersRes.error) throw ordersRes.error;
        if (subsRes.error) throw subsRes.error;
        if (plansRes.error) throw plansRes.error;

        const now = new Date();
        const currentMonthKey = now.toISOString().slice(0, 7);
        const sevenDaysMs = 7 * 86_400_000;

        const planByCode = new Map(
          (plansRes.data ?? []).map((p) => [p.code, p]),
        );

        const totalRevenueByCurrency: Record<string, number> = {};
        const monthRevenueByCurrency: Record<string, number> = {};
        const refundedByCurrency: Record<string, number> = {};
        const mrrByCurrency: Record<string, number> = {};

        let paidOrders = 0;
        let refundedOrders = 0;

        const monthlyMap = new Map<
          string,
          {
            month: string;
            revenueByCurrency: Record<string, number>;
            paidOrderCount: number;
            newSubscribers: number;
            activeSubscribers: number;
          }
        >();

        const ensureMonth = (month: string) => {
          let entry = monthlyMap.get(month);
          if (!entry) {
            entry = {
              month,
              revenueByCurrency: {},
              paidOrderCount: 0,
              newSubscribers: 0,
              activeSubscribers: 0,
            };
            monthlyMap.set(month, entry);
          }
          return entry;
        };

        for (const order of ordersRes.data ?? []) {
          const cur = order.currency || 'USD';
          const cents = Number(order.amount_cents) || 0;
          if (order.status === 'paid') {
            paidOrders += 1;
            addCurrencyAmount(totalRevenueByCurrency, cur, cents);
            const dateStr = order.paid_at || order.created_at;
            const monthKey = String(dateStr || '').slice(0, 7);
            if (monthKey === currentMonthKey) {
              addCurrencyAmount(monthRevenueByCurrency, cur, cents);
            }
            if (monthKey) {
              const m = ensureMonth(monthKey);
              addCurrencyAmount(m.revenueByCurrency, cur, cents);
              m.paidOrderCount += 1;
            }
          } else if (order.status === 'refunded') {
            refundedOrders += 1;
            addCurrencyAmount(refundedByCurrency, cur, cents);
          }
        }

        let activeSubscribers = 0;
        let expiringIn7Days = 0;
        const allSubs = subsRes.data ?? [];

        for (const sub of allSubs) {
          const createdMonth = String(sub.created_at || '').slice(0, 7);
          if (createdMonth) {
            ensureMonth(createdMonth).newSubscribers += 1;
          }
          if (isEffectiveActiveSub(sub)) {
            activeSubscribers += 1;
            if (sub.subscription_end) {
              const endMs = new Date(sub.subscription_end).getTime();
              if (endMs > now.getTime() && endMs <= now.getTime() + sevenDaysMs) {
                expiringIn7Days += 1;
              }
            }
            const plan = sub.plan_code ? planByCode.get(sub.plan_code) : null;
            if (plan && sub.source !== 'voucher') {
              const monthlyCents =
                plan.billing_interval === 'year'
                  ? Math.round(plan.price_cents / 12)
                  : plan.billing_interval === 'month'
                    ? plan.price_cents
                    : 0;
              if (monthlyCents > 0) {
                addCurrencyAmount(mrrByCurrency, plan.currency, monthlyCents);
              }
            }
          }
        }

        const monthlyTrends = [...monthlyMap.values()]
          .sort((a, b) => a.month.localeCompare(b.month))
          .slice(-12)
          .map((m) => ({
            ...m,
            activeSubscribers: allSubs.filter((s) => {
              if (!isEffectiveActiveSub(s)) return false;
              const createdM = String(s.created_at || '').slice(0, 7);
              const endM = s.subscription_end ? String(s.subscription_end).slice(0, 7) : null;
              return createdM <= m.month && (!endM || endM >= m.month);
            }).length,
          }));

        return jsonResponse({
          totalRevenueByCurrency,
          monthRevenueByCurrency,
          mrrByCurrency,
          refundedByCurrency,
          activeSubscribers,
          totalSubscribers: allSubs.length,
          expiringIn7Days,
          totalOrders: (ordersRes.data ?? []).length,
          paidOrders,
          refundedOrders,
          monthlyTrends,
        });
      }

      case 'list_plans': {
        const { serviceSupabase } = await requireAdminPermission(req, 'billing.read');
        const { data, error } = await serviceSupabase
          .from('membership_plans')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true });
        if (error) throw error;
        return jsonResponse({ plans: data ?? [] });
      }

      case 'upsert_plan': {
        const { user, serviceSupabase } = await requireAdminPermission(req, 'billing.manage');

        const code = typeof body.code === 'string' ? body.code.trim().toLowerCase() : '';
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const description =
          typeof body.description === 'string' ? body.description.trim().slice(0, 500) : null;
        const tier = typeof body.tier === 'string' ? body.tier.trim() : '';
        const billingInterval =
          typeof body.billing_interval === 'string' ? body.billing_interval.trim() : '';
        const priceCents = Math.round(Number(body.price_cents));
        const currency =
          typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : 'USD';
        const stripePriceId =
          typeof body.stripe_price_id === 'string' && body.stripe_price_id.trim()
            ? body.stripe_price_id.trim()
            : null;
        const stripeProductId =
          typeof body.stripe_product_id === 'string' && body.stripe_product_id.trim()
            ? body.stripe_product_id.trim()
            : null;
        const trialDays = Math.round(Number(body.trial_days ?? 0));
        const isActive = Boolean(body.is_active);
        const sortOrder = Math.round(Number(body.sort_order ?? 0));
        const entitlements =
          body.entitlements && typeof body.entitlements === 'object' && !Array.isArray(body.entitlements)
            ? body.entitlements
            : {
                ad_free: true,
                exclusive_skins: ['tetrio', '3d', 'colorful', 'hui'],
                member_badge: tier || 'basic',
                unlimited_username_change: true,
                friend_limit: tier === 'vip' ? 500 : 200,
              };

        if (!/^[a-z0-9][a-z0-9-_]{1,63}$/.test(code)) {
          throw new HttpError('套餐编码格式非法（仅支持小写字母、数字、连字符和下划线）', 400);
        }
        if (!name) throw new HttpError('套餐名称不能为空', 400);
        if (!VALID_TIERS.has(tier)) throw new HttpError('非法会员档位', 400);
        if (!VALID_INTERVALS.has(billingInterval)) throw new HttpError('非法计费周期', 400);
        if (!Number.isFinite(priceCents) || priceCents < 0) {
          throw new HttpError('价格必须为非负整数（分）', 400);
        }
        if (!/^[A-Z]{3}$/.test(currency)) {
          throw new HttpError('币种必须为 3 位大写字母（如 USD / CNY）', 400);
        }
        if (!Number.isFinite(trialDays) || trialDays < 0 || trialDays > 90) {
          throw new HttpError('试用天数必须在 0 到 90 之间', 400);
        }

        const { data: saved, error } = await serviceSupabase
          .from('membership_plans')
          .upsert(
            {
              code,
              name,
              description,
              tier,
              billing_interval: billingInterval,
              price_cents: priceCents,
              currency,
              stripe_price_id: stripePriceId,
              stripe_product_id: stripeProductId,
              trial_days: trialDays,
              entitlements,
              is_active: isActive,
              sort_order: Number.isFinite(sortOrder) ? sortOrder : 0,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'code' },
          )
          .select('*')
          .single();

        if (error) {
          if (error.code === '23505') {
            throw new HttpError('Stripe Price ID 已被其他套餐占用', 409);
          }
          throw error;
        }

        await writeAdminAuditLog(serviceSupabase, {
          adminUserId: user.id,
          actionType: 'membership_plan_updated',
          details: {
            code,
            name,
            price_cents: priceCents,
            currency,
            trial_days: trialDays,
            is_active: isActive,
            stripe_price_id: stripePriceId,
          },
          req,
        });

        return jsonResponse({ plan: saved });
      }

      case 'list_orders':
      case 'export_orders_csv': {
        const { serviceSupabase } = await requireAdminPermission(req, 'billing.read');

        const search = typeof body.search === 'string' ? body.search.trim().toLowerCase() : '';
        const channelFilter = typeof body.channel === 'string' ? body.channel : 'all';
        const statusFilter = typeof body.status === 'string' ? body.status : 'all';
        const dateFrom = typeof body.dateFrom === 'string' && body.dateFrom.trim() ? body.dateFrom.trim() : null;
        const dateTo = typeof body.dateTo === 'string' && body.dateTo.trim() ? body.dateTo.trim() : null;
        const page = Math.max(1, Number(body.page) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(body.pageSize) || 20));

        let query = serviceSupabase
          .from('billing_orders')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(5000);

        if (channelFilter !== 'all') query = query.eq('channel', channelFilter);
        if (statusFilter !== 'all') query = query.eq('status', statusFilter);
        if (dateFrom) query = query.gte('created_at', dateFrom);
        if (dateTo) query = query.lte('created_at', dateTo);

        const { data: rawOrders, error } = await query;
        if (error) throw error;

        const userIds = Array.from(
          new Set(
            (rawOrders ?? [])
              .flatMap((o) => [o.user_id, o.operator_id])
              .filter((id): id is string => typeof id === 'string' && id.length > 0),
          ),
        );

        const profileMap = new Map<string, { username: string; email: string }>();
        if (userIds.length > 0) {
          const { data: profiles } = await serviceSupabase
            .from('user_profiles')
            .select('id, username, email')
            .in('id', userIds);
          for (const p of profiles ?? []) {
            profileMap.set(p.id, { username: p.username, email: p.email });
          }
        }

        const enriched = (rawOrders ?? []).map((o) => {
          const userInfo = o.user_id ? profileMap.get(o.user_id) : null;
          const opInfo = o.operator_id ? profileMap.get(o.operator_id) : null;
          return {
            ...o,
            username: userInfo?.username ?? null,
            user_email: userInfo?.email ?? null,
            operator_username: opInfo?.username ?? null,
          };
        });

        const filtered = search
          ? enriched.filter((o) => {
              const hay = `${o.order_no} ${o.external_ref ?? ''} ${o.username ?? ''} ${o.user_email ?? ''} ${o.plan_code ?? ''} ${o.notes ?? ''}`.toLowerCase();
              return hay.includes(search);
            })
          : enriched;

        if (action === 'export_orders_csv') {
          const headers = [
            '订单号',
            '用户名',
            '用户邮箱',
            '套餐编码',
            '收款渠道',
            '金额(元)',
            '币种',
            '状态',
            '外部流水号',
            '周期开始',
            '周期结束',
            '支付时间',
            '退款时间',
            '操作员',
            '备注',
          ];
          const lines = [
            headers.map(escapeCsvCell).join(','),
            ...filtered.map((o) =>
              [
                o.order_no,
                o.username ?? '',
                o.user_email ?? '',
                o.plan_code ?? '',
                o.channel,
                ((Number(o.amount_cents) || 0) / 100).toFixed(2),
                o.currency,
                o.status,
                o.external_ref ?? '',
                o.period_start ?? '',
                o.period_end ?? '',
                o.paid_at ?? '',
                o.refunded_at ?? '',
                o.operator_username ?? '',
                o.notes ?? '',
              ]
                .map(escapeCsvCell)
                .join(','),
            ),
          ];
          const csv = `\uFEFF${lines.join('\r\n')}`;
          const stamp = new Date().toISOString().slice(0, 10);
          return jsonResponse({
            csv,
            filename: `billing-orders-${stamp}.csv`,
            rowCount: filtered.length,
          });
        }

        const total = filtered.length;
        const start = (page - 1) * pageSize;
        return jsonResponse({
          orders: filtered.slice(start, start + pageSize),
          total,
          page,
          pageSize,
        });
      }

      case 'create_manual_order': {
        const { user, serviceSupabase } = await requireAdminPermission(req, 'billing.manage');

        const targetUserIdInput =
          typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
        const targetEmailInput =
          typeof body.targetEmail === 'string' ? body.targetEmail.trim().toLowerCase() : '';
        const planCode =
          typeof body.planCode === 'string' && body.planCode.trim()
            ? body.planCode.trim()
            : '';
        const channel = typeof body.channel === 'string' ? body.channel.trim() : '';
        const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : null;
        const externalRef =
          typeof body.externalRef === 'string' && body.externalRef.trim()
            ? body.externalRef.trim().slice(0, 128)
            : null;
        const extendIfActive = body.extendIfActive !== false;

        if (!MANUAL_CHANNELS.has(channel)) {
          throw new HttpError('仅支持微信/支付宝/对公转账/赠予等手工录单渠道', 400);
        }
        if (!planCode) {
          throw new HttpError('请选择会员套餐', 400);
        }

        let targetProfile: { id: string; username: string; email: string } | null = null;
        if (targetUserIdInput) {
          const { data } = await serviceSupabase
            .from('user_profiles')
            .select('id, username, email')
            .eq('id', targetUserIdInput)
            .maybeSingle();
          targetProfile = data;
        } else if (targetEmailInput) {
          const { data } = await serviceSupabase
            .from('user_profiles')
            .select('id, username, email')
            .ilike('email', targetEmailInput)
            .limit(1)
            .maybeSingle();
          targetProfile = data;
        }

        if (!targetProfile) {
          throw new HttpError('未找到目标用户，请确认用户 ID 或邮箱准确无误', 404);
        }

        const { data: plan } = await serviceSupabase
          .from('membership_plans')
          .select('*')
          .eq('code', planCode)
          .maybeSingle();
        if (!plan) {
          throw new HttpError(`未找到套餐: ${planCode}`, 404);
        }

        const amountCents =
          body.amountCents !== undefined && body.amountCents !== null && body.amountCents !== ''
            ? Math.round(Number(body.amountCents))
            : channel === 'comp'
              ? 0
              : plan.price_cents;
        if (!Number.isFinite(amountCents) || amountCents < 0) {
          throw new HttpError('实付金额必须为非负整数', 400);
        }

        const currency =
          typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency.trim().toUpperCase())
            ? body.currency.trim().toUpperCase()
            : plan.currency;

        const durationDays =
          body.durationDays !== undefined && body.durationDays !== null && body.durationDays !== ''
            ? Number(body.durationDays)
            : null;
        if (durationDays !== null && (!Number.isFinite(durationDays) || durationDays <= 0 || durationDays > 3650)) {
          throw new HttpError('有效天数必须在 1 到 3650 之间', 400);
        }

        const { data: authData } = await serviceSupabase.auth.admin.getUserById(targetProfile.id);
        const authoritativeEmail = authData?.user?.email || targetProfile.email;

        const { data: existingSub } = await serviceSupabase
          .from('subscribers')
          .select('id, subscription_end, stripe_customer_id')
          .eq('user_id', targetProfile.id)
          .maybeSingle();

        const now = new Date();
        const baseStart =
          extendIfActive &&
          existingSub?.subscription_end &&
          new Date(existingSub.subscription_end).getTime() > now.getTime()
            ? new Date(existingSub.subscription_end)
            : now;

        const periodStart = baseStart.toISOString();
        const periodEnd = computePeriodEnd(baseStart, plan.billing_interval, durationDays);
        const friendLimit = deriveFriendLimit(plan.entitlements, plan.tier);
        const orderNo = generateOrderNo(channel === 'comp' ? 'CMP' : 'MAN');

        const { data: order, error: orderErr } = await serviceSupabase
          .from('billing_orders')
          .insert({
            order_no: orderNo,
            user_id: targetProfile.id,
            plan_code: plan.code,
            channel,
            amount_cents: amountCents,
            currency,
            status: 'paid',
            external_ref: externalRef,
            period_start: periodStart,
            period_end: periodEnd,
            operator_id: user.id,
            notes,
            metadata: { duration_days: durationDays, extend_if_active: extendIfActive },
            paid_at: now.toISOString(),
          })
          .select('*')
          .single();

        if (orderErr) {
          if (orderErr.code === '23505') {
            throw new HttpError('该外部流水号已存在，请勿重复录单', 409);
          }
          throw orderErr;
        }

        const { error: subErr } = await serviceSupabase.from('subscribers').upsert(
          {
            user_id: targetProfile.id,
            email: authoritativeEmail,
            subscribed: true,
            status: 'active',
            plan_code: plan.code,
            source: channel === 'comp' ? 'voucher' : 'manual',
            subscription_tier: plan.tier,
            current_period_start: now.toISOString(),
            subscription_end: periodEnd,
            cancel_at_period_end: false,
            friend_limit: friendLimit,
            stripe_customer_id: existingSub?.stripe_customer_id ?? null,
            updated_at: now.toISOString(),
          },
          { onConflict: 'user_id' },
        );
        if (subErr) throw subErr;

        await writeAdminAuditLog(serviceSupabase, {
          adminUserId: user.id,
          actionType: 'manual_billing_order_created',
          targetUserId: targetProfile.id,
          targetUsername: targetProfile.username,
          details: {
            order_no: orderNo,
            plan_code: plan.code,
            channel,
            amount_cents: amountCents,
            currency,
            external_ref: externalRef,
            period_end: periodEnd,
            notes,
          },
          req,
        });

        return jsonResponse({ order, subscription_end: periodEnd });
      }

      case 'update_order_status': {
        const { user, serviceSupabase } = await requireAdminPermission(req, 'billing.manage');

        const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
        const nextStatus = typeof body.status === 'string' ? body.status.trim() : '';
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : null;
        const revokeMembership = Boolean(body.revokeMembership);

        if (!orderId || !['refunded', 'void'].includes(nextStatus)) {
          throw new HttpError('仅支持将订单标记为已退款（refunded）或已作废（void）', 400);
        }

        const { data: order, error: fetchErr } = await serviceSupabase
          .from('billing_orders')
          .select('*')
          .eq('id', orderId)
          .maybeSingle();
        if (fetchErr || !order) {
          throw new HttpError('订单不存在', 404);
        }

        if (order.status === nextStatus) {
          return jsonResponse({ order });
        }

        const nowIso = new Date().toISOString();
        const mergedNotes = reason
          ? [order.notes, `[${nextStatus}] ${reason}`].filter(Boolean).join(' | ')
          : order.notes;

        const { data: updated, error: updErr } = await serviceSupabase
          .from('billing_orders')
          .update({
            status: nextStatus,
            refunded_at: nextStatus === 'refunded' ? nowIso : order.refunded_at,
            notes: mergedNotes,
            updated_at: nowIso,
          })
          .eq('id', orderId)
          .select('*')
          .single();
        if (updErr) throw updErr;

        if (revokeMembership && order.user_id) {
          const { data: sub } = await serviceSupabase
            .from('subscribers')
            .select('id, source')
            .eq('user_id', order.user_id)
            .maybeSingle();
          if (sub && (sub.source !== 'stripe' || order.channel === 'stripe')) {
            await serviceSupabase
              .from('subscribers')
              .update({
                subscribed: false,
                status: 'canceled',
                subscription_end: nowIso,
                cancel_at_period_end: false,
                updated_at: nowIso,
              })
              .eq('id', sub.id);
          }
        }

        await writeAdminAuditLog(serviceSupabase, {
          adminUserId: user.id,
          actionType: 'billing_order_status_updated',
          targetUserId: order.user_id,
          details: {
            order_id: orderId,
            order_no: order.order_no,
            previous_status: order.status,
            new_status: nextStatus,
            revoke_membership: revokeMembership,
            reason,
          },
          req,
        });

        return jsonResponse({ order: updated });
      }

      case 'list_subscribers': {
        const { serviceSupabase } = await requireAdminPermission(req, 'billing.read');

        const search = typeof body.search === 'string' ? body.search.trim().toLowerCase() : '';
        const statusFilter = typeof body.status === 'string' ? body.status : 'all';
        const tierFilter = typeof body.tier === 'string' ? body.tier : 'all';
        const sourceFilter = typeof body.source === 'string' ? body.source : 'all';

        const [subsRes, plansRes] = await Promise.all([
          serviceSupabase
            .from('subscribers')
            .select('*')
            .order('updated_at', { ascending: false }),
          serviceSupabase.from('membership_plans').select('code, name'),
        ]);
        if (subsRes.error) throw subsRes.error;
        if (plansRes.error) throw plansRes.error;

        const planNameMap = new Map((plansRes.data ?? []).map((p) => [p.code, p.name]));
        const userIds = (subsRes.data ?? [])
          .map((s) => s.user_id)
          .filter((id): id is string => typeof id === 'string');

        const profileMap = new Map<string, { username: string; email: string; account_status: string }>();
        if (userIds.length > 0) {
          const { data: profiles } = await serviceSupabase
            .from('user_profiles')
            .select('id, username, email, account_status')
            .in('id', userIds);
          for (const p of profiles ?? []) {
            profileMap.set(p.id, {
              username: p.username,
              email: p.email,
              account_status: p.account_status,
            });
          }
        }

        const rows = (subsRes.data ?? []).map((s) => {
          const prof = s.user_id ? profileMap.get(s.user_id) : null;
          const active = isEffectiveActiveSub(s);
          return {
            id: s.id,
            user_id: s.user_id,
            username: prof?.username || s.email.split('@')[0],
            email: prof?.email || s.email,
            account_status: prof?.account_status || 'active',
            subscribed: active,
            status: active ? s.status : s.status === 'canceled' ? 'canceled' : 'expired',
            plan_code: s.plan_code,
            plan_name: s.plan_code ? planNameMap.get(s.plan_code) ?? s.plan_code : null,
            source: s.source,
            subscription_tier: active ? s.subscription_tier || 'basic' : 'free',
            current_period_start: s.current_period_start,
            subscription_end: s.subscription_end,
            cancel_at_period_end: Boolean(s.cancel_at_period_end),
            has_stripe_customer: Boolean(s.stripe_customer_id),
            created_at: s.created_at,
            updated_at: s.updated_at,
          };
        });

        const filtered = rows.filter((r) => {
          if (search) {
            const hay = `${r.username} ${r.email} ${r.plan_code ?? ''}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          if (statusFilter === 'active' && !r.subscribed) return false;
          if (statusFilter === 'inactive' && r.subscribed) return false;
          if (tierFilter !== 'all' && r.subscription_tier !== tierFilter) return false;
          if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
          return true;
        });

        return jsonResponse({ subscribers: filtered, total: filtered.length });
      }

      default:
        throw new HttpError(`Unsupported action: ${action}`, 400);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    console.error('[admin-billing] unexpected error:', error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      500,
    );
  }
});
