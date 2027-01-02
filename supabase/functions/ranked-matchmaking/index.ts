import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { assertUserNotBanned, HttpError } from '../_shared/security.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

interface QueueEntry {
  userId: string;
  username: string;
  rating: number;
  ratingDeviation: number;
  socket: WebSocket;
  joinedAt: number;
}

function tierFor(rating: number): string {
  if (rating >= 2400) return 'master';
  if (rating >= 2000) return 'diamond';
  if (rating >= 1750) return 'platinum';
  if (rating >= 1500) return 'gold';
  if (rating >= 1250) return 'silver';
  return 'bronze';
}

class RankedQueue {
  private queue: Map<string, QueueEntry> = new Map();
  private paired: Set<string> = new Set();
  private supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  private send(socket: WebSocket | undefined, message: any) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      try { socket.send(JSON.stringify(message)); } catch (err) { console.error('[ranked] send failed:', err); }
    }
  }

  private broadcastQueue() {
    const entries = [...this.queue.entries()];
    entries.forEach(([userId, entry]) => {
      const others = entries.filter(([id]) => id !== userId);
      this.send(entry.socket, {
        type: 'queue_update',
        playersInQueue: entries.length,
        playersInGame: this.paired.size,
        estimatedWaitSeconds: this.estimateWait(entry.rating),
        ratingRange: this.rangeFor(entry),
      });
    });
  }

  private rangeFor(entry: QueueEntry): number {
    const waited = (Date.now() - entry.joinedAt) / 1000;
    const base = 100;
    return Math.min(600, Math.round(base + waited * 15));
  }

  private estimateWait(rating: number): number {
    const inQueue = this.queue.size;
    if (inQueue <= 1) return 60;
    if (rating < 1200) return 30;
    if (rating < 1600) return 45;
    if (rating < 2000) return 60;
    return 90;
  }

  private async loadRating(userId: string): Promise<{ rating: number; rd: number }> {
    const { data: season } = await this.supabase
      .from('league_seasons')
      .select('id')
      .eq('status', 'active')
      .maybeSingle();
    if (season) {
      const { data: ranking } = await this.supabase
        .from('league_rankings')
        .select('rating, rating_deviation')
        .eq('season_id', season.id)
        .eq('user_id', userId)
        .maybeSingle();
      if (ranking?.rating) {
        return { rating: Number(ranking.rating), rd: Number(ranking.rating_deviation ?? 350) };
      }
    }
    return { rating: 1500, rd: 350 };
  }

  private async generateRoomCode(): Promise<string | null> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const { data: existing } = await this.supabase
        .from('battle_rooms')
        .select('id')
        .eq('room_code', code)
        .eq('status', 'waiting')
        .maybeSingle();
      if (!existing) return code;
    }
    return null;
  }

  async joinQueue(userId: string, socket: WebSocket, username: string) {
    // Re-joining replaces the previous entry.
    const previous = this.queue.get(userId);
    if (previous && previous.socket !== socket) {
      try { previous.socket.close(4000, 'Replaced queued session'); } catch { /* ignore */ }
    }
    const { rating, rd } = await this.loadRating(userId);
    this.queue.set(userId, { userId, username, rating, ratingDeviation: rd, socket, joinedAt: Date.now() });
    socket.onclose = () => {
      const current = this.queue.get(userId);
      if (current && current.socket === socket) {
        this.queue.delete(userId);
        this.broadcastQueue();
      }
      this.paired.delete(userId);
    };
    this.broadcastQueue();
    await this.tryMatch(userId);
  }

  leaveQueue(userId: string) {
    this.queue.delete(userId);
    this.broadcastQueue();
  }

  async tryMatch(joiningUserId: string) {
    if (!this.queue.has(joiningUserId)) return;
    let best: QueueEntry | null = null;
    let bestDiff = Infinity;
    for (const [userId, candidate] of this.queue) {
      if (userId === joiningUserId) continue;
      const diff = Math.abs(candidate.rating - this.queue.get(joiningUserId)!.rating);
      if (diff < bestDiff) { bestDiff = diff; best = candidate; }
    }
    if (!best) return;
    const self = this.queue.get(joiningUserId)!;
    const allowed = Math.max(this.rangeFor(self), this.rangeFor(best));
    if (bestDiff > allowed) return;
    // One match per pair; remove both from queue.
    this.queue.delete(self.userId);
    this.queue.delete(best.userId);
    await this.createMatch(self, best);
    this.broadcastQueue();
  }

  async createMatch(a: QueueEntry, b: QueueEntry) {
    try {
      const roomCode = await this.generateRoomCode();
      if (!roomCode) throw new Error('Unable to allocate room code');
      const { data: season } = await this.supabase
        .from('league_seasons')
        .select('id')
        .eq('status', 'active')
        .maybeSingle();
      const { data: room, error: roomError } = await this.supabase
        .from('battle_rooms')
        .insert({
          room_code: roomCode,
          mode: 'versus',
          max_players: 2,
          current_players: 2,
          created_by: a.userId,
          status: 'waiting',
          custom_settings: { ranked: true, auto_start: true, best_of: 5 },
        })
        .select()
        .single();
      if (roomError || !room) throw roomError || new Error('Room creation failed');

      const participants = [
        { room_id: room.id, user_id: a.userId, username: a.username, position: 1, status: 'active', score: 1, team: 'A' },
        { room_id: room.id, user_id: b.userId, username: b.username, position: 2, status: 'active', score: 1, team: 'B' },
      ];
      const { error: participantError } = await this.supabase.from('battle_participants').insert(participants);
      if (participantError) throw participantError;

      const seed = `ranked-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
      const { data: match, error: matchError } = await this.supabase
        .from('ranked_matches')
        .insert({
          room_id: room.id,
          season_id: season?.id || null,
          player1_id: a.userId,
          player2_id: b.userId,
          player1_rating: a.rating,
          player2_rating: b.rating,
          best_of: 5,
          current_game: 1,
          status: 'in_progress',
          match_type: 'ranked',
          seed,
          started_at: new Date().toISOString(),
        })
        .select()
        .single();
      if (matchError || !match) throw matchError || new Error('Match creation failed');

      this.paired.add(a.userId);
      this.paired.add(b.userId);

      this.send(a.socket, {
        type: 'match_found',
        matchId: match.id,
        roomId: room.id,
        seed,
        bestOf: 5,
        opponent: { id: b.userId, username: b.username, rating: Math.round(b.rating), tier: tierFor(b.rating) },
        you: { rating: Math.round(a.rating), tier: tierFor(a.rating) },
        playerSlot: 1,
      });
      this.send(b.socket, {
        type: 'match_found',
        matchId: match.id,
        roomId: room.id,
        seed,
        bestOf: 5,
        opponent: { id: a.userId, username: a.username, rating: Math.round(a.rating), tier: tierFor(a.rating) },
        you: { rating: Math.round(b.rating), tier: tierFor(b.rating) },
        playerSlot: 2,
      });
    } catch (err) {
      console.error('[ranked] createMatch failed:', err);
      // Put both back so the client can retry.
      this.queue.set(a.userId, a);
      this.queue.set(b.userId, b);
      this.send(a.socket, { type: 'queue_error', message: 'Failed to create ranked match. Retrying.' });
      this.send(b.socket, { type: 'queue_error', message: 'Failed to create ranked match. Retrying.' });
    }
  }
}

const rankedQueue = new RankedQueue();

serve(async (req) => {
  const upgrade = req.headers.get('upgrade') || '';
  if (upgrade.toLowerCase() !== 'websocket') {
    return new Response('Expected WebSocket connection', { status: 426 });
  }
  const { socket, response } = Deno.upgradeWebSocket(req);
  let user: { id: string; user_metadata?: Record<string, unknown>; email?: string } | null = null;
  const authDeadline = Date.now() + 15_000;

  const usernameFor = (u: NonNullable<typeof user>) =>
    (u.user_metadata as any)?.username || u.email?.split('@')[0] || 'Player';

  socket.onopen = () => {
    rankedQueue['send'](socket, { type: 'auth_required' });
  };

  socket.onmessage = (event) => {
    try {
      const message = JSON.parse(event.data);
      if (!user) {
        if (Date.now() > authDeadline) {
          socket.close(4001, 'Auth timeout');
          return;
        }
        if (message.type !== 'auth' || typeof message.access_token !== 'string' || !message.access_token.trim()) {
          socket.close(4001, 'Auth required');
          return;
        }
        void rankedQueue['supabase'].auth.getUser(message.access_token.trim()).then(async ({ data, error }) => {
          if (error || !data?.user) {
            socket.close(4001, 'Invalid access token');
            return;
          }
          try {
            await assertUserNotBanned(rankedQueue['supabase'], data.user.id);
          } catch (banErr) {
            const msg = banErr instanceof HttpError ? banErr.message : 'Account is banned';
            rankedQueue['send'](socket, { type: 'error', code: 'account_banned', message: msg });
            socket.close(4003, msg.slice(0, 120));
            return;
          }
          user = data.user;
          rankedQueue['send'](socket, { type: 'auth_ok', userId: user.id, queueSize: 0 });
          rankedQueue['send'](socket, { type: 'connected', userId: user.id, queueSize: 0 });
        });
        return;
      }
      if (message.type === 'ping') {
        rankedQueue['send'](socket, { type: 'pong', pingId: message.pingId });
      } else if (message.type === 'join_queue') {
        void rankedQueue.joinQueue(user.id, socket, usernameFor(user));
      } else if (message.type === 'leave_queue') {
        rankedQueue.leaveQueue(user.id);
      }
    } catch (err) {
      console.error('[ranked] bad message:', err);
    }
  };
  return response;
});