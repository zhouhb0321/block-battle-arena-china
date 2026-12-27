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