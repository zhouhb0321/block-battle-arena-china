import { supabase } from '@/integrations/supabase/client';

export interface RankedQueueUser {
  id: string;
  username?: string;
}

export interface RankedFallbackMatch {
  matchId: string;
  roomId: string;
  seed: string;
  bestOf: number;
  playerSlot: 1 | 2;
  opponentId: string;
  opponentUsername: string;
  opponentRating: number;
  yourRating: number;
}

interface WaitingRoom {
  id: string;
  room_code: string;
  created_by: string;
  created_at?: string;
  current_players: number;
  custom_settings?: { ranked?: boolean; host_rating?: number; host_username?: string } | null;
}

export function pickOlderRankedRoom(rooms: WaitingRoom[], selfId: string): WaitingRoom | null {
  const candidates = rooms
    .filter(room => room.created_by !== selfId && room.current_players < 2 && room.custom_settings?.ranked)
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  return candidates[0] || null;
}

async function listWaitingRankedRooms(): Promise<WaitingRoom[]> {
  const { data, error } = await supabase
    .from('battle_rooms')
    .select('id, room_code, created_by, created_at, current_players, custom_settings, status')
    .eq('status', 'waiting')
    .eq('mode', 'versus')
    .lt('current_players', 2)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error) throw error;
  return ((data || []) as WaitingRoom[]).filter(room => room.custom_settings?.ranked);
}

async function joinRoom(room: WaitingRoom, user: RankedQueueUser): Promise<void> {
  const { data: existing } = await supabase
    .from('battle_participants')
    .select('id')
    .eq('room_id', room.id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!existing) {
    const { error } = await supabase.from('battle_participants').insert({
      room_id: room.id,
      user_id: user.id,
      username: user.username || 'Player',
      position: 2,
      status: 'active',
      team: 'B',
    });
    if (error) throw error;
  }
  await supabase
    .from('battle_rooms')
    .update({ current_players: 2 })
    .eq('id', room.id);
}

async function createWaitingRoom(user: RankedQueueUser, rating: number): Promise<WaitingRoom> {
  const roomCode = String(Math.floor(100000 + Math.random() * 900000));
  const { data, error } = await supabase
    .from('battle_rooms')
    .insert({
      room_code: roomCode,
      mode: 'versus',
      max_players: 2,
      current_players: 1,
      created_by: user.id,
      status: 'waiting',
      allow_spectators: false,
      custom_settings: {
        ranked: true,
        auto_start: true,
        best_of: 5,
        host_rating: rating,
        host_username: user.username || 'Player',
      },
    })
    .select('id, room_code, created_by, created_at, current_players, custom_settings')
    .single();
  if (error || !data) throw error || new Error('无法创建排位房间');

  const { error: joinError } = await supabase.from('battle_participants').insert({
    room_id: data.id,
    user_id: user.id,
    username: user.username || 'Player',
    position: 1,
    status: 'active',
    team: 'A',
  });
  if (joinError) throw joinError;
  return data as WaitingRoom;
}

async function closeOwnWaitingRoom(roomId: string, userId: string): Promise<void> {
  await supabase
    .from('battle_rooms')
    .update({ status: 'finished' })
    .eq('id', roomId)
    .eq('created_by', userId)
    .eq('status', 'waiting');
}

async function buildMatch(
  room: WaitingRoom,
  user: RankedQueueUser,
  rating: number,
  seasonId: string | null,
): Promise<RankedFallbackMatch> {
  const { data: participants, error } = await supabase
    .from('battle_participants')
    .select('user_id, username, position')
    .eq('room_id', room.id)
    .order('position', { ascending: true });
  if (error) throw error;
  const self = (participants || []).find(p => p.user_id === user.id);
  const opponent = (participants || []).find(p => p.user_id !== user.id);
  if (!self || !opponent) {
    throw new Error('排位对手尚未就绪');
  }

  const playerSlot: 1 | 2 = self.position === 2 ? 2 : 1;
  const seed = `ranked-${room.id}`;
  const hostRating = Number(room.custom_settings?.host_rating || 1500);
  const opponentRating = playerSlot === 1 ? 1500 : hostRating;

  let matchId = room.id;
  const player1Id = playerSlot === 1 ? user.id : opponent.user_id;
  const player2Id = playerSlot === 1 ? opponent.user_id : user.id;
  const { data: existingMatch } = await supabase
    .from('ranked_matches')
    .select('id, seed')
    .eq('room_id', room.id)
    .maybeSingle();

  if (existingMatch?.id) {
    matchId = existingMatch.id;
  } else if (playerSlot === 1) {
    const { data: created } = await supabase
      .from('ranked_matches')
      .insert({
        room_id: room.id,
        season_id: seasonId,
        player1_id: player1Id,
        player2_id: player2Id,
        player1_rating: rating,
        player2_rating: opponentRating,
        best_of: 5,
        current_game: 1,
        status: 'in_progress',
        match_type: 'ranked',
        seed,
        started_at: new Date().toISOString(),
      })
      .select('id')
      .maybeSingle();
    if (created?.id) matchId = created.id;
  } else {
    for (let attempt = 0; attempt < 8; attempt++) {
      const { data: waited } = await supabase
        .from('ranked_matches')
        .select('id')
        .eq('room_id', room.id)
        .maybeSingle();
      if (waited?.id) {
        matchId = waited.id;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  return {
    matchId,
    roomId: room.id,
    seed,
    bestOf: 5,
    playerSlot,
    opponentId: opponent.user_id,
    opponentUsername: opponent.username || 'Opponent',
    opponentRating,
    yourRating: rating,
  };
}

export async function searchRankedMatchOnExistingBackend(options: {
  user: RankedQueueUser;
  rating: number;
  seasonId: string | null;
  signal: AbortSignal;
  onQueueUpdate?: (playersInQueue: number) => void;
}): Promise<RankedFallbackMatch> {
  const { user, rating, seasonId, signal, onQueueUpdate } = options;
  let ownedRoom: WaitingRoom | null = null;

  const abortIfNeeded = () => {
    if (signal.aborted) {
      throw new DOMException('Ranked search cancelled', 'AbortError');
    }
  };

  try {
    abortIfNeeded();
    const waiting = await listWaitingRankedRooms();
    onQueueUpdate?.(waiting.length);
    const openRoom = pickOlderRankedRoom(waiting, user.id);
    if (openRoom) {
      await joinRoom(openRoom, user);
      return await buildMatch(openRoom, user, rating, seasonId);
    }

    ownedRoom = await createWaitingRoom(user, rating);
    onQueueUpdate?.(1);

    while (!signal.aborted) {
      const latest = await listWaitingRankedRooms();
      onQueueUpdate?.(latest.length);
      const older = pickOlderRankedRoom(latest, user.id);
      if (older && ownedRoom && String(older.created_at || '') <= String(ownedRoom.created_at || '')) {
        await closeOwnWaitingRoom(ownedRoom.id, user.id);
        ownedRoom = null;
        await joinRoom(older, user);
        return await buildMatch(older, user, rating, seasonId);
      }

      const { data: participants } = await supabase
        .from('battle_participants')
        .select('user_id')
        .eq('room_id', ownedRoom.id);
      if ((participants || []).length >= 2) {
        const readyRoom = ownedRoom;
        ownedRoom = null;
        return await buildMatch(readyRoom, user, rating, seasonId);
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new DOMException('Ranked search cancelled', 'AbortError');
  } finally {
    if (signal.aborted && ownedRoom) {
      await closeOwnWaitingRoom(ownedRoom.id, user.id);
    }
  }
}
