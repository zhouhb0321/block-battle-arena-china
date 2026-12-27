import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  corsHeaders,
  createServiceSupabase,
  getTrustedClientIp,
  HttpError,
  jsonResponse,
  requireServiceRole,
} from '../_shared/security.ts';

interface RateLimitRequest {
  attempt_type: 'login' | 'registration' | 'password_reset';
  identifier?: string;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    requireServiceRole(req);

    const supabase = createServiceSupabase();
    const ip_address = getTrustedClientIp(req);

    const { attempt_type, identifier }: RateLimitRequest = await req.json();

    if (!attempt_type) {
      return jsonResponse({ error: 'Missing required parameters' }, 400);
    }

    const { data: existingRecord, error: fetchError } = await supabase
      .from('auth_rate_limits')
      .select('*')
      .eq('ip_address', ip_address)
      .eq('attempt_type', attempt_type)
      .single();

    if (fetchError && fetchError.code !== 'PGRST116') {
      console.error('Error fetching rate limit record:', fetchError);
      return jsonResponse({ error: 'Database error' }, 500);
    }

    const now = new Date();
    const oneHour = 60 * 60 * 1000;

    const limits = {
      login: { maxAttempts: 5, windowMs: oneHour, blockDurationMs: 30 * 60 * 1000 },
      registration: { maxAttempts: 3, windowMs: oneHour, blockDurationMs: 60 * 60 * 1000 },
      password_reset: { maxAttempts: 3, windowMs: oneHour, blockDurationMs: 60 * 60 * 1000 },
    };

    const limit = limits[attempt_type];

    if (existingRecord) {
      if (existingRecord.blocked_until && new Date(existingRecord.blocked_until) > now) {
        const blockedUntil = new Date(existingRecord.blocked_until);
        return jsonResponse(
          {
            blocked: true,
            blocked_until: blockedUntil.toISOString(),
            message: `Too many ${attempt_type} attempts. Try again later.`,
          },
          429,
        );
      }

      const firstAttemptTime = new Date(existingRecord.first_attempt);
      const timeSinceFirst = now.getTime() - firstAttemptTime.getTime();

      if (timeSinceFirst > limit.windowMs) {
        const { error: updateError } = await supabase
          .from('auth_rate_limits')
          .update({
            attempts: 1,
            first_attempt: now.toISOString(),
            last_attempt: now.toISOString(),
            blocked_until: null,
          })
          .eq('id', existingRecord.id);

        if (updateError) {
          console.error('Error resetting rate limit:', updateError);
        }

        return jsonResponse({ allowed: true, attempts: 1, limit: limit.maxAttempts });
      }

      const newAttempts = existingRecord.attempts + 1;
      let blockedUntil: string | null = null;

      if (newAttempts >= limit.maxAttempts) {
        blockedUntil = new Date(now.getTime() + limit.blockDurationMs).toISOString();
      }

      const { error: updateError } = await supabase
        .from('auth_rate_limits')
        .update({
          attempts: newAttempts,
          last_attempt: now.toISOString(),
          blocked_until: blockedUntil,
        })
        .eq('id', existingRecord.id);

      if (updateError) {
        console.error('Error updating rate limit:', updateError);
      }

      if (newAttempts >= limit.maxAttempts) {
        await supabase.from('security_events').insert({
          event_type: `${attempt_type}_rate_limit_exceeded`,
          event_data: {
            ip_address,
            identifier,
            attempts: newAttempts,
            blocked_until: blockedUntil,
          },
          ip_address,
          user_agent: req.headers.get('user-agent'),
        });
      }

      if (blockedUntil) {
        return jsonResponse(
          {
            blocked: true,
            blocked_until: blockedUntil,
            message: `Too many ${attempt_type} attempts. Account temporarily blocked.`,
          },
          429,
        );
      }

      return jsonResponse({
        allowed: true,
        attempts: newAttempts,
        limit: limit.maxAttempts,
        remaining: limit.maxAttempts - newAttempts,
      });
    }

    const { error: insertError } = await supabase.from('auth_rate_limits').insert({
      ip_address,
      attempt_type,
      attempts: 1,
      first_attempt: now.toISOString(),
      last_attempt: now.toISOString(),
    });

    if (insertError) {
      console.error('Error creating rate limit record:', insertError);
      return jsonResponse({ error: 'Database error' }, 500);
    }

    return jsonResponse({
      allowed: true,
      attempts: 1,
      limit: limit.maxAttempts,
      remaining: limit.maxAttempts - 1,
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    console.error('Unexpected error:', error);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});