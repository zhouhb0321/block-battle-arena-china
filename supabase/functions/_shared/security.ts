import { createClient, type SupabaseClient, type User } from 'https://esm.sh/@supabase/supabase-js@2';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Derive client IP from edge-injected headers only (never from request body). */
export function getTrustedClientIp(req: Request): string {
  const cf = req.headers.get('cf-connecting-ip');
  if (cf?.trim()) return cf.trim();

  const realIp = req.headers.get('x-real-ip');
  if (realIp?.trim()) return realIp.trim();

  const fly = req.headers.get('fly-client-ip');
  if (fly?.trim()) return fly.trim();

  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }

  return '0.0.0.0';
}

/** Public site URL for Stripe redirects — configured server-side, not from browser Origin. */
export function getPublicAppUrl(): string {
  const configured =
    Deno.env.get('APP_PUBLIC_URL') ??
    Deno.env.get('SITE_URL') ??
    Deno.env.get('PUBLIC_APP_URL');
  if (!configured?.trim()) {
    throw new HttpError('APP_PUBLIC_URL is not configured', 500);
  }
  return configured.trim().replace(/\/$/, '');
}

export async function requireAuthUser(req: Request): Promise<{ user: User; token: string }> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    throw new HttpError('Unauthorized', 401);
  }
  const token = authHeader.replace('Bearer ', '').trim();
  if (!token) throw new HttpError('Unauthorized', 401);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    throw new HttpError('Unauthorized', 401);
  }
  return { user: data.user, token };
}

export function requireServiceRole(req: Request): void {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const authHeader = req.headers.get('Authorization');
  if (!serviceKey || authHeader !== `Bearer ${serviceKey}`) {
    throw new HttpError('Forbidden', 403);
  }
}

/** Cron jobs or internal callers: service role or KEEP_ALIVE_CRON_SECRET bearer. */
export function requireCronOrServiceRole(req: Request): void {
  try {
    requireServiceRole(req);
    return;
  } catch {
    // continue
  }
  const secret = Deno.env.get('KEEP_ALIVE_CRON_SECRET') ?? '';
  const authHeader = req.headers.get('Authorization');
  if (secret && authHeader === `Bearer ${secret}`) return;
  throw new HttpError('Forbidden', 403);
}

export const MAX_VALIDATE_REPLAY_BYTES = 2_000_000;
export const MAX_SAVE_REPLAY_BYTES = 4_000_000;

export async function readJsonBodyLimited(req: Request, maxBytes = MAX_VALIDATE_REPLAY_BYTES): Promise<unknown> {
  const raw = await req.text();
  if (raw.length > maxBytes) {
    throw new HttpError('Request body too large', 413);
  }
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

/** Per-user rate limit using auth_rate_limits (service role writes). */
export async function assertUserRateLimit(
  serviceSupabase: SupabaseClient,
  req: Request,
  userId: string,
  attemptType: string,
  maxAttempts: number,
  windowMs: number,
): Promise<void> {
  const ip = getTrustedClientIp(req);
  const now = new Date();

  const { data: existing } = await serviceSupabase
    .from('auth_rate_limits')
    .select('*')
    .eq('attempt_type', attemptType)
    .eq('ip_address', ip)
    .eq('identifier', userId)
    .maybeSingle();

  if (existing) {
    if (existing.blocked_until && new Date(existing.blocked_until) > now) {
      throw new HttpError('Too many requests', 429);
    }
    const firstAt = new Date(existing.first_attempt).getTime();
    if (now.getTime() - firstAt > windowMs) {
      await serviceSupabase.from('auth_rate_limits').update({
        attempts: 1,
        first_attempt: now.toISOString(),
        last_attempt: now.toISOString(),
        blocked_until: null,
      }).eq('id', existing.id);
      return;
    }
    const next = (existing.attempts ?? 0) + 1;
    if (next > maxAttempts) {
      const blockedUntil = new Date(now.getTime() + windowMs).toISOString();
      await serviceSupabase.from('auth_rate_limits').update({
        attempts: next,
        last_attempt: now.toISOString(),
        blocked_until: blockedUntil,
      }).eq('id', existing.id);
      throw new HttpError('Too many requests', 429);
    }
    await serviceSupabase.from('auth_rate_limits').update({
      attempts: next,
      last_attempt: now.toISOString(),
    }).eq('id', existing.id);
    return;
  }

  await serviceSupabase.from('auth_rate_limits').insert({
    ip_address: ip,
    attempt_type: attemptType,
    identifier: userId,
    attempts: 1,
    first_attempt: now.toISOString(),
    last_attempt: now.toISOString(),
  });
}

export function createServiceSupabase(): SupabaseClient {
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

export async function assertUserCanControlRoomBots(
  serviceSupabase: SupabaseClient,
  userId: string,
  roomId: string,
): Promise<void> {
  const { data: isAdmin, error: adminError } = await serviceSupabase.rpc('is_admin', {
    _user_id: userId,
  });
  if (!adminError && isAdmin === true) return;

  const { data: room } = await serviceSupabase
    .from('battle_rooms')
    .select('created_by')
    .eq('id', roomId)
    .maybeSingle();

  if (room?.created_by === userId) return;

  const { data: participant } = await serviceSupabase
    .from('battle_participants')
    .select('user_id')
    .eq('room_id', roomId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!participant) {
    throw new HttpError('Forbidden', 403);
  }
}

export type AdminPermission =
  | 'admin.access'
  | 'users.read'
  | 'users.manage'
  | 'roles.manage'
  | 'membership.grant'
  | 'billing.read'
  | 'billing.manage'
  | 'ads.read'
  | 'ads.manage'
  | 'ads.settlements'
  | 'audit.read';

export async function assertUserNotBanned(
  serviceSupabase: SupabaseClient,
  userId: string,
): Promise<void> {
  const { data, error } = await serviceSupabase
    .from('user_profiles')
    .select('account_status, banned_until, ban_reason')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.error('[security] failed to check account status:', error);
    throw new HttpError('Service temporarily unavailable', 503);
  }

  if (!data) return;

  if (data.account_status === 'banned' || data.account_status === 'suspended') {
    const stillActive =
      !data.banned_until || new Date(data.banned_until).getTime() > Date.now();
    if (stillActive) {
      const reason =
        typeof data.ban_reason === 'string' && data.ban_reason.trim()
          ? `: ${data.ban_reason.trim().slice(0, 200)}`
          : '';
      throw new HttpError(`Account is ${data.account_status}${reason}`, 403);
    }
  }
}

export async function requireAdminPermission(
  req: Request,
  permission: AdminPermission,
  serviceSupabase?: SupabaseClient,
): Promise<{
  user: User;
  token: string;
  serviceSupabase: SupabaseClient;
  roles: string[];
}> {
  const { user, token } = await requireAuthUser(req);
  const svc = serviceSupabase ?? createServiceSupabase();

  await assertUserNotBanned(svc, user.id);

  const { data: allowed, error: permError } = await svc.rpc('has_permission', {
    _user_id: user.id,
    _perm: permission,
  });

  if (permError || allowed !== true) {
    throw new HttpError('Forbidden', 403);
  }

  const { data: roleRows } = await svc
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id);

  const roles = (roleRows ?? [])
    .map((row: { role?: string | null }) => row.role)
    .filter((r): r is string => typeof r === 'string' && r.length > 0);

  return { user, token, serviceSupabase: svc, roles };
}

export interface AdminAuditLogParams {
  adminUserId: string;
  actionType: string;
  targetUserId?: string | null;
  targetUsername?: string | null;
  details?: Record<string, unknown>;
  req?: Request;
}

export async function writeAdminAuditLog(
  serviceSupabase: SupabaseClient,
  params: AdminAuditLogParams,
): Promise<void> {
  const { error } = await serviceSupabase.from('admin_activity_logs').insert({
    admin_user_id: params.adminUserId,
    action_type: params.actionType,
    target_user_id: params.targetUserId ?? null,
    target_username: params.targetUsername ?? null,
    details: params.details ?? {},
    ip_address: params.req ? getTrustedClientIp(params.req) : null,
    user_agent: params.req ? params.req.headers.get('user-agent') : null,
  });

  if (error) {
    console.error('[security] failed to write admin audit log:', error);
  }
}