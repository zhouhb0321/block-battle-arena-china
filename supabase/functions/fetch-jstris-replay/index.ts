import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import {
  corsHeaders,
  HttpError,
  jsonResponse,
  requireAuthUser,
} from '../_shared/security.ts';

const JSTRIS_REPLAY_ID = /^\d{1,12}$/;

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    await requireAuthUser(req);

    const { replayId } = await req.json();

    if (!replayId || !JSTRIS_REPLAY_ID.test(String(replayId))) {
      return jsonResponse({ error: 'Valid numeric replay ID is required' }, 400);
    }

    const replayIdStr = String(replayId);

    console.log(`[Jstris Proxy] Fetching replay ID: ${replayIdStr}`);

    const endpoints = [
      `https://jstris.jezevec10.com/api/replay/${replayIdStr}`,
      `https://jstris.jezevec10.com/api/game/${replayIdStr}`,
      `https://jstris.jezevec10.com/replay/${replayIdStr}/data`,
      `https://jstris.jezevec10.com/api/replay/getData?replayId=${replayIdStr}`,
    ];

    let lastError: Error | null = null;

    for (const endpoint of endpoints) {
      try {
        console.log(`[Jstris Proxy] Trying endpoint: ${endpoint}`);

        const response = await fetch(endpoint, {
          method: 'GET',
          headers: {
            'User-Agent': 'TetrisReplayBot/1.0',
            Accept: 'application/json',
          },
        });

        if (response.ok) {
          const contentType = response.headers.get('content-type');

          if (contentType && contentType.includes('application/json')) {
            const data = await response.json();
            console.log(`[Jstris Proxy] Success from: ${endpoint}`);
            return jsonResponse(data);
          }

          const text = await response.text();
          try {
            const data = JSON.parse(text);
            console.log(`[Jstris Proxy] Success (text parsed) from: ${endpoint}`);
            return jsonResponse(data);
          } catch {
            console.warn(`[Jstris Proxy] Response is not JSON from: ${endpoint}`);
          }
        } else {
          console.warn(`[Jstris Proxy] Failed (${response.status}): ${endpoint}`);
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        console.error(`[Jstris Proxy] Error from ${endpoint}:`, error);
      }
    }

    const errorMessage = lastError
      ? `Failed to fetch Jstris replay: ${lastError.message}`
      : 'All Jstris API endpoints failed. The replay may not exist or Jstris may be unavailable.';

    console.error(`[Jstris Proxy] All attempts failed for replay ${replayIdStr}`);

    return jsonResponse(
      {
        error: errorMessage,
        replayId: replayIdStr,
      },
      404,
    );
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    console.error('[Jstris Proxy] Unexpected error:', error);

    return jsonResponse(
      {
        error: error instanceof Error ? error.message : 'Unknown error occurred',
        type: 'internal_error',
      },
      500,
    );
  }
});