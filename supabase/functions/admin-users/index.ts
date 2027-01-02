import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  computePeriodEnd,
  deriveFriendLimit,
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

const VALID_ROLES = new Set([
  'admin',
  'ops_admin',
  'ad_manager',
  'finance_viewer',
  'moderator',
  'user',
]);

const VALID_ACCOUNT_STATUSES = new Set(['active', 'suspended', 'banned']);
const VALID_MANUAL_CHANNELS = new Set([
  'comp',
  'manual_wechat',
  'manual_alipay',
  'manual_bank',
]);

interface AuthUserSummary {
  id: string;
  email: string | null;
  email_confirmed_at: string | null;
  last_sign_in_at: string | null;
  created_at: string | null;
}

async function listAllAuthUsers(
  serviceSupabase: SupabaseClient,
): Promise<Map<string, AuthUserSummary>> {
  const map = new Map<string, AuthUserSummary>();
  const perPage = 1000;
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await serviceSupabase.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) {
      console.error('[admin-users] listUsers failed:', error);
      break;
    }
    const users = data?.users ?? [];
    for (const u of users) {
      map.set(u.id, {
        id: u.id,
        email: u.email ?? null,
        email_confirmed_at: u.email_confirmed_at ?? null,
        last_sign_in_at: u.last_sign_in_at ?? null,
        created_at: u.created_at ?? null,
      });
    }
    if (users.length < perPage) break;
  }
  return map;
}

function isEffectiveActiveSub(sub: {
  subscribed?: boolean | null;
  status?: string | null;
  subscription_end?: string | null;
} | null | undefined): boolean {
  if (!sub || !sub.subscribed) return false;
  if (!['active', 'trialing', 'past_due'].includes(String(sub.status || 'active'))) {
    return false;
  }
  if (!sub.subscription_end) return true;
  return new Date(sub.subscription_end).getTime() > Date.now();
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const body = (await readJsonBodyLimited(req, 256_000)) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';

    switch (action) {
      case 'list': {
        const { serviceSupabase } = await requireAdminPermission(req, 'users.read');

        const search = typeof body.search === 'string' ? body.search.trim().toLowerCase() : '';
        const statusFilter = typeof body.status === 'string' ? body.status : 'all';
        const tierFilter = typeof body.tier === 'string' ? body.tier : 'all';
        const roleFilter = typeof body.role === 'string' ? body.role : 'all';
        const page = Math.max(1, Number(body.page) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(body.pageSize) || 20));

        const [profilesRes, subsRes, rolesRes, authMap] = await Promise.all([
          serviceSupabase
            .from('user_profiles')
            .select(
              'id, username, email, avatar_url, rating, rank, games_played, games_won, user_type, subscription_tier, friend_limit, account_status, banned_until, ban_reason, banned_by, last_seen_at, created_at, updated_at',
            )
            .order('created_at', { ascending: false }),
          serviceSupabase
            .from('subscribers')
            .select(
              'user_id, subscribed, status, plan_code, source, subscription_tier, subscription_end, current_period_start, cancel_at_period_end, stripe_customer_id',
            ),
          serviceSupabase.from('user_roles').select('user_id, role'),
          listAllAuthUsers(serviceSupabase),
        ]);

        if (profilesRes.error) throw profilesRes.error;
        if (subsRes.error) throw subsRes.error;
        if (rolesRes.error) throw rolesRes.error;

        const subByUser = new Map<string, Record<string, unknown>>();
        for (const s of subsRes.data ?? []) {
          if (s.user_id) subByUser.set(s.user_id, s);
        }

        const rolesByUser = new Map<string, string[]>();
        for (const r of rolesRes.data ?? []) {
          const list = rolesByUser.get(r.user_id) ?? [];
          list.push(r.role);
          rolesByUser.set(r.user_id, list);
        }

        const combined = (profilesRes.data ?? []).map((p) => {
          const authInfo = authMap.get(p.id);
          const sub = subByUser.get(p.id) as
            | {
                subscribed: boolean;
                status: string;
                plan_code: string | null;
                source: string;
                subscription_tier: string | null;
                subscription_end: string | null;
                current_period_start: string | null;
                cancel_at_period_end: boolean;
                stripe_customer_id: string | null;
              }
            | undefined;
          const roles = rolesByUser.get(p.id) ?? ['user'];
          const effectiveSubscribed = isEffectiveActiveSub(sub);
          const effectiveTier = effectiveSubscribed
            ? sub?.subscription_tier || p.subscription_tier || 'basic'
            : 'free';

          return {
            id: p.id,
            username: p.username,
            email: authInfo?.email || p.email,
            avatar_url: p.avatar_url,
            rating: p.rating,
            rank: p.rank,
            games_played: p.games_played,
            games_won: p.games_won,
            user_type: p.user_type,
            friend_limit: p.friend_limit,
            account_status: p.account_status || 'active',
            banned_until: p.banned_until,
            ban_reason: p.ban_reason,
            banned_by: p.banned_by,
            last_seen_at: p.last_seen_at,
            created_at: p.created_at,
            email_confirmed_at: authInfo?.email_confirmed_at ?? null,
            last_sign_in_at: authInfo?.last_sign_in_at ?? null,
            roles,
            subscription_tier: effectiveTier,
            subscription: {
              subscribed: effectiveSubscribed,
              status: sub?.status ?? 'inactive',
              plan_code: sub?.plan_code ?? null,
              source: sub?.source ?? null,
              subscription_tier: effectiveTier,
              subscription_end: sub?.subscription_end ?? null,
              cancel_at_period_end: Boolean(sub?.cancel_at_period_end),
              has_stripe_customer: Boolean(sub?.stripe_customer_id),
            },
          };
        });

        const summary = {
          totalUsers: combined.length,
          activeMembers: combined.filter((u) => u.subscription.subscribed).length,
          bannedUsers: combined.filter((u) => u.account_status !== 'active').length,
          staffCount: combined.filter((u) =>
            u.roles.some((r) => r !== 'user'),
          ).length,
        };

        const filtered = combined.filter((u) => {
          if (search) {
            const hay = `${u.username} ${u.email} ${u.id}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          if (statusFilter !== 'all' && u.account_status !== statusFilter) {
            return false;
          }
          if (tierFilter !== 'all') {
            if (tierFilter === 'paid') {
              if (!u.subscription.subscribed) return false;
            } else if (u.subscription_tier !== tierFilter) {
              return false;
            }
          }
          if (roleFilter !== 'all' && !u.roles.includes(roleFilter)) {
            return false;
          }
          return true;
        });

        const total = filtered.length;
        const start = (page - 1) * pageSize;
        const users = filtered.slice(start, start + pageSize);

        return jsonResponse({ users, total, page, pageSize, summary });
      }

      case 'set_status': {
        const { user, serviceSupabase, roles: callerRoles } = await requireAdminPermission(
          req,
          'users.manage',
        );

        const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
        const accountStatus =
          typeof body.accountStatus === 'string' ? body.accountStatus.trim() : '';
        const banReason =
          typeof body.banReason === 'string' ? body.banReason.trim().slice(0, 500) : null;
        const bannedUntilRaw =
          typeof body.bannedUntil === 'string' && body.bannedUntil.trim()
            ? body.bannedUntil.trim()
            : null;
        const revokeSessions = body.revokeSessions !== false;

        if (!targetUserId || !VALID_ACCOUNT_STATUSES.has(accountStatus)) {
          throw new HttpError('Invalid targetUserId or accountStatus', 400);
        }
        if (targetUserId === user.id && accountStatus !== 'active') {
          throw new HttpError('不能封禁或停用自己的账号', 400);
        }

        let bannedUntil: string | null = null;
        if (accountStatus !== 'active' && bannedUntilRaw) {
          const parsed = new Date(bannedUntilRaw);
          if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
            throw new HttpError('解封时间必须是未来的有效时间', 400);
          }
          bannedUntil = parsed.toISOString();
        }

        const { data: targetRoles } = await serviceSupabase
          .from('user_roles')
          .select('role')
          .eq('user_id', targetUserId);
        const targetIsAdmin = (targetRoles ?? []).some((r) => r.role === 'admin');
        if (targetIsAdmin && !callerRoles.includes('admin')) {
          throw new HttpError('仅超级管理员可以变更超级管理员账号状态', 403);
        }

        const { data: targetProfile, error: profileErr } = await serviceSupabase
          .from('user_profiles')
          .select('id, username, account_status')
          .eq('id', targetUserId)
          .maybeSingle();
        if (profileErr || !targetProfile) {
          throw new HttpError('用户不存在', 404);
        }

        const updatePayload =
          accountStatus === 'active'
            ? {
                account_status: 'active',
                banned_until: null,
                ban_reason: null,
                banned_by: null,
                updated_at: new Date().toISOString(),
              }
            : {
                account_status: accountStatus,
                banned_until: bannedUntil,
                ban_reason: banReason || '违反社区规范',
                banned_by: user.id,
                updated_at: new Date().toISOString(),
              };

        const { error: updateErr } = await serviceSupabase
          .from('user_profiles')
          .update(updatePayload)
          .eq('id', targetUserId);
        if (updateErr) throw updateErr;

        if (accountStatus !== 'active' && revokeSessions) {
          await serviceSupabase.from('user_sessions').delete().eq('user_id', targetUserId);
          try {
            // Best-effort Supabase Auth session revocation if supported.
            const adminAuth = serviceSupabase.auth.admin as unknown as {
              signOut?: (jwt: string, scope?: string) => Promise<unknown>;
            };
            if (typeof adminAuth.signOut === 'function') {
              await adminAuth.signOut(targetUserId, 'global');
            }
          } catch {
            // Client AuthContext & Edge guards enforce immediate sign-out on account_status.
          }
        }

        await writeAdminAuditLog(serviceSupabase, {
          adminUserId: user.id,
          actionType: 'user_status_changed',
          targetUserId,
          targetUsername: targetProfile.username,
          details: {
            previous_status: targetProfile.account_status,
            new_status: accountStatus,
            ban_reason: updatePayload.ban_reason,
            banned_until: updatePayload.banned_until,
            revoke_sessions: accountStatus !== 'active' ? revokeSessions : false,
          },
          req,
        });

        return jsonResponse({ success: true, userId: targetUserId, accountStatus });
      }

      case 'set_roles': {
        const { user, serviceSupabase, roles: callerRoles } = await requireAdminPermission(
          req,
          'roles.manage',
        );

        if (!callerRoles.includes('admin')) {
          throw new HttpError('仅超级管理员可以分配或调整后台角色', 403);
        }

        const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
        const rawRoles = Array.isArray(body.roles) ? body.roles : null;
        if (!targetUserId || !rawRoles) {
          throw new HttpError('Invalid targetUserId or roles', 400);
        }

        const desiredRoles = Array.from(
          new Set(
            rawRoles
              .filter((r): r is string => typeof r === 'string')
              .map((r) => r.trim())
              .filter((r) => r.length > 0),
          ),
        );

        for (const r of desiredRoles) {
          if (!VALID_ROLES.has(r)) {
            throw new HttpError(`非法角色: ${r}`, 400);
          }
        }

        if (desiredRoles.length === 0) {
          desiredRoles.push('user');
        }

        const { data: targetProfile, error: profileErr } = await serviceSupabase
          .from('user_profiles')
          .select('id, username, subscription_tier')
          .eq('id', targetUserId)
          .maybeSingle();
        if (profileErr || !targetProfile) {
          throw new HttpError('用户不存在', 404);
        }

        const { data: currentRows, error: currentErr } = await serviceSupabase
          .from('user_roles')
          .select('role')
          .eq('user_id', targetUserId);
        if (currentErr) throw currentErr;

        const currentRoles = (currentRows ?? []).map((r) => r.role as string);
        const removingAdmin =
          currentRoles.includes('admin') && !desiredRoles.includes('admin');

        if (removingAdmin) {
          const { data: allAdmins, error: adminCountErr } = await serviceSupabase
            .from('user_roles')
            .select('user_id')
            .eq('role', 'admin');
          if (adminCountErr) throw adminCountErr;
          const uniqueAdminIds = new Set((allAdmins ?? []).map((a) => a.user_id));
          if (uniqueAdminIds.size <= 1 && uniqueAdminIds.has(targetUserId)) {
            throw new HttpError('系统必须保留至少一名超级管理员，无法移除最后一个 admin', 400);
          }
        }

        const toAdd = desiredRoles.filter((r) => !currentRoles.includes(r));
        const toRemove = currentRoles.filter((r) => !desiredRoles.includes(r));

        if (toRemove.length > 0) {
          const { error: delErr } = await serviceSupabase
            .from('user_roles')
            .delete()
            .eq('user_id', targetUserId)
            .in('role', toRemove);
          if (delErr) throw delErr;
        }

        if (toAdd.length > 0) {
          const { error: insErr } = await serviceSupabase.from('user_roles').insert(
            toAdd.map((role) => ({
              user_id: targetUserId,
              role,
              granted_by: user.id,
            })),
          );
          if (insErr) throw insErr;
        }

        const nextUserType = desiredRoles.includes('admin')
          ? 'admin'
          : targetProfile.subscription_tier === 'vip'
            ? 'vip'
            : targetProfile.subscription_tier && targetProfile.subscription_tier !== 'free'
              ? 'premium'
              : 'regular';

        await serviceSupabase
          .from('user_profiles')
          .update({ user_type: nextUserType, updated_at: new Date().toISOString() })
          .eq('id', targetUserId);

        await writeAdminAuditLog(serviceSupabase, {
          adminUserId: user.id,
          actionType: 'user_roles_updated',
          targetUserId,
          targetUsername: targetProfile.username,
          details: {
            previous_roles: currentRoles,
            new_roles: desiredRoles,
            added: toAdd,
            removed: toRemove,
          },
          req,
        });

        return jsonResponse({ success: true, userId: targetUserId, roles: desiredRoles });
      }

      case 'grant_membership': {
        const { user, serviceSupabase } = await requireAdminPermission(req, 'membership.grant');

        const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
        const mode = typeof body.mode === 'string' ? body.mode.trim() : 'grant';
        const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : null;

        if (!targetUserId || !['grant', 'extend', 'revoke'].includes(mode)) {
          throw new HttpError('Invalid targetUserId or mode', 400);
        }

        const { data: targetProfile } = await serviceSupabase
          .from('user_profiles')
          .select('id, username, email')
          .eq('id', targetUserId)
          .maybeSingle();
        if (!targetProfile) {
          throw new HttpError('用户不存在', 404);
        }

        if (mode === 'revoke') {
          const nowIso = new Date().toISOString();
          const { data: existingSub } = await serviceSupabase
            .from('subscribers')
            .select('id, plan_code, subscription_tier, subscription_end')
            .eq('user_id', targetUserId)
            .maybeSingle();

          if (existingSub) {
            const { error: revokeErr } = await serviceSupabase
              .from('subscribers')
              .update({
                subscribed: false,
                status: 'canceled',
                subscription_end: nowIso,
                cancel_at_period_end: false,
                updated_at: nowIso,
              })
              .eq('id', existingSub.id);
            if (revokeErr) throw revokeErr;
          }

          await writeAdminAuditLog(serviceSupabase, {
            adminUserId: user.id,
            actionType: 'membership_revoked',
            targetUserId,
            targetUsername: targetProfile.username,
            details: {
              previous_plan_code: existingSub?.plan_code ?? null,
              previous_end: existingSub?.subscription_end ?? null,
              notes,
            },
            req,
          });

          return jsonResponse({ success: true, mode: 'revoke' });
        }

        const planCode =
          typeof body.planCode === 'string' && body.planCode.trim()
            ? body.planCode.trim()
            : 'basic-monthly';
        const channel =
          typeof body.channel === 'string' && VALID_MANUAL_CHANNELS.has(body.channel)
            ? body.channel
            : 'comp';
        const durationDays =
          body.durationDays !== undefined && body.durationDays !== null && body.durationDays !== ''
            ? Number(body.durationDays)
            : null;
        if (durationDays !== null && (!Number.isFinite(durationDays) || durationDays <= 0 || durationDays > 3650)) {
          throw new HttpError('有效天数必须在 1 到 3650 之间', 400);
        }

        const { data: plan, error: planErr } = await serviceSupabase
          .from('membership_plans')
          .select('*')
          .eq('code', planCode)
          .maybeSingle();
        if (planErr || !plan) {
          throw new HttpError(`未找到套餐: ${planCode}`, 404);
        }

        const { data: authData } = await serviceSupabase.auth.admin.getUserById(targetUserId);
        const authoritativeEmail = authData?.user?.email || targetProfile.email;
        if (!authoritativeEmail) {
          throw new HttpError('目标用户缺少邮箱地址，无法开通会员', 400);
        }

        const { data: existingSub } = await serviceSupabase
          .from('subscribers')
          .select('id, subscription_end, stripe_customer_id')
          .eq('user_id', targetUserId)
          .maybeSingle();

        const now = new Date();
        const baseStart =
          mode === 'extend' &&
          existingSub?.subscription_end &&
          new Date(existingSub.subscription_end).getTime() > now.getTime()
            ? new Date(existingSub.subscription_end)
            : now;

        const periodStart = now.toISOString();
        const periodEnd = computePeriodEnd(baseStart, plan.billing_interval, durationDays);
        const friendLimit = deriveFriendLimit(plan.entitlements, plan.tier);
        const source = channel === 'comp' ? 'voucher' : 'manual';

        const amountCents =
          body.amountCents !== undefined && body.amountCents !== null && body.amountCents !== ''
            ? Math.max(0, Math.round(Number(body.amountCents)))
            : channel === 'comp'
              ? 0
              : plan.price_cents;

        const currency =
          typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency.trim().toUpperCase())
            ? body.currency.trim().toUpperCase()
            : plan.currency;

        const externalRef =
          typeof body.externalRef === 'string' && body.externalRef.trim()
            ? body.externalRef.trim().slice(0, 128)
            : null;

        const orderNo = generateOrderNo(channel === 'comp' ? 'CMP' : 'MAN');

        const { data: order, error: orderErr } = await serviceSupabase
          .from('billing_orders')
          .insert({
            order_no: orderNo,
            user_id: targetUserId,
            plan_code: plan.code,
            channel,
            amount_cents: amountCents,
            currency,
            status: 'paid',
            external_ref: externalRef,
            period_start: baseStart.toISOString(),
            period_end: periodEnd,
            operator_id: user.id,
            notes,
            metadata: { mode, duration_days: durationDays },
            paid_at: periodStart,
          })
          .select('*')
          .single();

        if (orderErr) {
          if (orderErr.code === '23505') {
            throw new HttpError('该外部流水号已录单，请勿重复提交', 409);
          }
          throw orderErr;
        }

        const { error: upsertErr } = await serviceSupabase.from('subscribers').upsert(
          {
            user_id: targetUserId,
            email: authoritativeEmail,
            subscribed: true,
            status: 'active',
            plan_code: plan.code,
            source,
            subscription_tier: plan.tier,
            current_period_start: periodStart,
            subscription_end: periodEnd,
            cancel_at_period_end: false,
            friend_limit: friendLimit,
            stripe_customer_id: existingSub?.stripe_customer_id ?? null,
            updated_at: periodStart,
          },
          { onConflict: 'user_id' },
        );
        if (upsertErr) throw upsertErr;

        await writeAdminAuditLog(serviceSupabase, {
          adminUserId: user.id,
          actionType: mode === 'extend' ? 'membership_extended' : 'membership_granted',
          targetUserId,
          targetUsername: targetProfile.username,
          details: {
            order_no: orderNo,
            plan_code: plan.code,
            channel,
            amount_cents: amountCents,
            currency,
            period_end: periodEnd,
            notes,
          },
          req,
        });

        return jsonResponse({
          success: true,
          order,
          subscription_end: periodEnd,
        });
      }

      case 'user_history': {
        const { user, serviceSupabase } = await requireAdminPermission(req, 'users.read');
        const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
        if (!targetUserId) {
          throw new HttpError('Missing targetUserId', 400);
        }

        const [canBillingRes, canAuditRes] = await Promise.all([
          serviceSupabase.rpc('has_permission', { _user_id: user.id, _perm: 'billing.read' }),
          serviceSupabase.rpc('has_permission', { _user_id: user.id, _perm: 'audit.read' }),
        ]);

        const canViewBilling = canBillingRes.data === true;
        const canViewAudit = canAuditRes.data === true;

        const [ordersRes, auditRes] = await Promise.all([
          canViewBilling
            ? serviceSupabase
                .from('billing_orders')
                .select(
                  'id, order_no, plan_code, channel, amount_cents, currency, status, external_ref, period_start, period_end, notes, paid_at, refunded_at, created_at',
                )
                .eq('user_id', targetUserId)
                .order('created_at', { ascending: false })
                .limit(50)
            : Promise.resolve({ data: [], error: null }),
          canViewAudit
            ? serviceSupabase
                .from('admin_activity_logs')
                .select('id, admin_user_id, action_type, target_username, details, created_at')
                .eq('target_user_id', targetUserId)
                .order('created_at', { ascending: false })
                .limit(50)
            : Promise.resolve({ data: [], error: null }),
        ]);

        if (ordersRes.error) throw ordersRes.error;
        if (auditRes.error) throw auditRes.error;

        return jsonResponse({
          orders: ordersRes.data ?? [],
          auditLogs: auditRes.data ?? [],
          canViewBilling,
          canViewAudit,
        });
      }

      default:
        throw new HttpError(`Unsupported action: ${action}`, 400);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    console.error('[admin-users] unexpected error:', error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      500,
    );
  }
});
