import {
  corsHeaders,
  createServiceSupabase,
  HttpError,
  jsonResponse,
  requireCronOrServiceRole,
} from '../_shared/security.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    if (req.method !== 'POST' && req.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    requireCronOrServiceRole(req);

    const supabase = createServiceSupabase();

    const { error } = await supabase.from('security_events').insert({
      event_type: 'database_keepalive',
      severity: 'info',
      source: 'cron',
      event_data: { timestamp: new Date().toISOString(), type: 'scheduled_heartbeat' },
    });

    if (error) throw error;

    return jsonResponse({ success: true, timestamp: new Date().toISOString() });
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    return jsonResponse({ error: message }, 500);
  }
});