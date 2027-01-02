import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { Glicko2Calculator, type Glicko2Rating } from '../_shared/glicko2.ts';
import { assertUserNotBanned, HttpError } from '../_shared/security.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

type RoomPhase = 'waiting' | 'countdown' | 'playing' | 'paused' | 'round_over' | 'finished';

interface ParticipantInfo {
  id: string;
  username: string;
  team?: 'A' | 'B';
  ready?: boolean;
  alive?: boolean;
}

interface BattleRoom {
  id: string;
  participants: Map<string, WebSocket>;
  spectators: Map<string, WebSocket>;
  usernames: Map<string, string>;
  gameState: Map<string, any>;
  mode: 'versus' | 'battle_royale' | 'league' | 'team_battle';
  maxPlayers: number;
  hostId: string;
  teamMode: boolean;
  teamSize: number;
  customSettings: Record<string, any>;
  teamScoring?: string;
  currentMatch: number;
  scores: Map<string, number>; // round wins (first to 3 in 1v1)
  phase: RoomPhase;
  round: number;
  seed: string | null;
  countdownEndsAt: number | null;
  teams?: Map<string, 'A' | 'B'>;
  teamStats?: Map<'A' | 'B', { alive: number; totalScore: number; avgAPM: number }>;
  countdownTimer?: number;
  hasRecordedResult?: boolean;
  dbStatus: string;
  rankedMatchId?: string | null;
  rankedRoundWins?: Map<string, number>;
  rankedBestOf?: number;
}

const MAX_ROUNDS_TO_WIN = 3;
const COUNTDOWN_MS = 3000;

class BattleManager {
  private rooms: Map<string, BattleRoom> = new Map();
  supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false },
  });

  private createRoomState(roomData: any): BattleRoom {
    const room: BattleRoom = {
      id: roomData.id,
      participants: new Map(),
      spectators: new Map(),
      usernames: new Map(),
      gameState: new Map(),
      mode: roomData.mode,
      maxPlayers: Number(roomData.max_players) || 8,
      hostId: roomData.created_by,
      teamMode: Boolean(roomData.team_mode || roomData.custom_settings?.team_mode || roomData.mode === 'team_battle'),
      teamSize: Number(roomData.team_size || roomData.custom_settings?.team_size || 1),
      customSettings: (roomData.custom_settings && typeof roomData.custom_settings === 'object') ? roomData.custom_settings : {},
      teamScoring: roomData.custom_settings?.team_scoring,
      currentMatch: 1,
      scores: new Map(),
      phase: 'waiting',
      round: 0,
      seed: null,
      countdownEndsAt: null,
      teams: new Map(),
      teamStats: new Map([
        ['A', { alive: 0, totalScore: 0, avgAPM: 0 }],
        ['B', { alive: 0, totalScore: 0, avgAPM: 0 }],
      ]),
      dbStatus: roomData.status || 'waiting',
      rankedMatchId: roomData.ranked_match_id || roomData.custom_settings?.ranked_match_id || null,
      rankedBestOf: Number(roomData.custom_settings?.best_of) || 5,
    };
    // Ranked rooms are created with a matching ranked_matches row; look it up
    // lazily during the first result write if it was not embedded.
    this.rooms.set(room.id, room);
    return room;
  }

  private async getRoom(roomId: string): Promise<BattleRoom | null> {
    let room = this.rooms.get(roomId);
    if (room) return room;
    const { data: roomData, error } = await this.supabase
      .from('battle_rooms')
      .select('*')
      .eq('id', roomId)
      .maybeSingle();
    if (error || !roomData) return null;
    room = this.createRoomState(roomData);
    return room;
  }

  private async loadParticipants(roomId: string): Promise<ParticipantInfo[]> {
    const { data } = await this.supabase
      .from('battle_participants')
      .select('user_id, username, team, score, status')
      .eq('room_id', roomId);
    if (!data) return [];
    return data.map((p: any) => ({
      id: p.user_id,
      username: p.username || 'Player',
      team: p.team || undefined,
      ready: p.score === 1,
      alive: p.status !== 'eliminated',
    }));
  }

  private participantList(room: BattleRoom): ParticipantInfo[] {
    return [...room.participants.keys()].map(id => ({
      id,
      username: room.usernames.get(id) || 'Player',
      team: room.teams?.get(id),
      alive: room.gameState.get(id)?.alive !== false,
    }));
  }

  private send(socket: WebSocket | undefined, message: any) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify(message));
      } catch (err) {
        console.error('[battle-ws] send failed:', err);
      }
    }
  }

  async joinRoom(
    roomId: string,
    userId: string,
    socket: WebSocket,
    options: { spectator?: boolean; username?: string } = {},
  ): Promise<boolean> {
    const room = await this.getRoom(roomId);
    if (!room || room.phase === 'finished') return false;

    // Reject non-participants. Participants must exist in battle_participants.
    const dbParticipants = await this.loadParticipants(roomId);
    const dbParticipant = dbParticipants.find(p => p.id === userId);
    if (!options.spectator && !dbParticipant) return false;
    if (options.spectator && !dbParticipant) {
      const { data: roomRow } = await this.supabase
        .from('battle_rooms')
        .select('allow_spectators')
        .eq('id', roomId)
        .maybeSingle();
      if (roomRow && roomRow.allow_spectators === false) return false;
    }

    // Enforce the room capacity based on the authoritative DB value.
    if (!options.spectator) {
      if (!room.participants.has(userId) && room.participants.size >= room.maxPlayers) {
        return false;
      }
      // Replace a stale connection for the same user.
      const existing = room.participants.get(userId);
      if (existing && existing !== socket) {
        try { existing.close(4000, 'Replaced by new connection'); } catch { /* ignore */ }
      }
    }

    const username = dbParticipant?.username || options.username || 'Player';
    room.usernames.set(userId, username);

    if (options.spectator) {
      room.spectators.set(userId, socket);
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'ping') {
            this.send(socket, { type: 'pong', pingId: message.pingId });
          } else if (message.type === 'request_sync') {
            this.send(socket, this.buildSyncState(room, dbParticipants));
          }
        } catch { /* ignore malformed */ }
      };
      socket.onclose = () => {
        room.spectators.delete(userId);
        this.broadcastToRoom(roomId, { type: 'spectator_left', spectatorCount: room.spectators.size });
      };
      this.broadcastToRoom(roomId, { type: 'spectator_joined', spectatorCount: room.spectators.size });
      this.send(socket, { type: 'spectator_init', ...this.buildSyncState(room, dbParticipants), spectatorCount: room.spectators.size });
      return true;
    }

    // Assign team for team battle mode if the DB row has no team yet.
    if (room.teamMode) {
      let assignedTeam = dbParticipant?.team as 'A' | 'B' | undefined;
      if (!assignedTeam) {
        const teamACount = [...room.teams!.values()].filter(t => t === 'A').length;
        const teamBCount = [...room.teams!.values()].filter(t => t === 'B').length;
        assignedTeam = teamACount <= teamBCount ? 'A' : 'B';
        await this.supabase
          .from('battle_participants')
          .update({ team: assignedTeam })
          .eq('room_id', roomId)
          .eq('user_id', userId);
      }
      room.teams!.set(userId, assignedTeam);
    }

    room.participants.set(userId, socket);
    if (!room.gameState.has(userId)) {
      room.gameState.set(userId, { alive: true, score: 0, apm: 0 });
    }
    if (!room.scores.has(userId)) room.scores.set(userId, 0);

    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        this.handleMessage(roomId, userId, message, socket);
      } catch (err) {
        console.error('[battle-ws] bad message:', err);
      }
    };

    socket.onclose = () => {
      // Only act if this is still the active socket for the user.
      if (room.participants.get(userId) === socket) {
        this.leaveRoom(roomId, userId);
      }
    };

    const participants = await this.loadParticipants(roomId);
    const list = participants.map(p => ({
      ...p,
      alive: room.gameState.get(p.id)?.alive !== false,
    }));
    this.broadcastToRoom(roomId, {
      type: 'player_joined',
      userId,
      participants: list,
      totalPlayers: room.participants.size,
      spectatorCount: room.spectators.size,
    });
    // Backwards-compatible: consumers that listen for participant_update.
    this.broadcastToRoom(roomId, { type: 'participant_update', participants: list });
    this.send(socket, this.buildSyncState(room, participants));

    // Ranked rooms (auto_start) begin as soon as both matched players are
    // connected; the server still drives the countdown and seed.
    if (
      room.customSettings?.auto_start &&
      room.phase === 'waiting' &&
      room.participants.size >= room.maxPlayers
    ) {
      await this.startRound(room, room.hostId, { auto: true });
    }

    return true;
  }

  private buildSyncState(room: BattleRoom, dbParticipants?: ParticipantInfo[]) {
    return {
      type: 'sync_state',
      roomId: room.id,
      mode: room.mode,
      phase: room.phase,
      seed: room.seed,
      round: room.round,
      currentMatch: room.currentMatch,
      hostId: room.hostId,
      maxPlayers: room.maxPlayers,
      teamMode: room.teamMode,
      teamSize: room.teamSize,
      customSettings: room.customSettings,
      countdownEndsAt: room.countdownEndsAt,
      gameState: Object.fromEntries(room.gameState),
      scores: Object.fromEntries(room.scores),
      participants: dbParticipants
        ? dbParticipants.map(p => ({
            ...p,
            team: room.teams?.get(p.id) || p.team,
            alive: room.gameState.get(p.id)?.alive !== false,
          }))
        : this.participantList(room),
      teamStats: room.teamStats ? Object.fromEntries(room.teamStats) : null,
    };
  }

  leaveRoom(roomId: string, userId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    room.participants.delete(userId);
    room.spectators.delete(userId);

    // A dropped connection during a round gets a short grace period so brief
    // network blips or view transitions do not instantly count as a loss.
    if (room.phase === 'playing' && room.mode === 'versus') {
      const disconnectedUserId = userId;
      setTimeout(() => {
        const current = this.rooms.get(roomId);
        if (!current || current !== room) return;
        if (current.phase !== 'playing') return;
        if (current.participants.has(disconnectedUserId)) return; // reconnected
        const otherAlive = [...current.participants.keys()].filter(
          id => id !== disconnectedUserId && current.gameState.get(id)?.alive !== false,
        );
        if (otherAlive.length === 0) return;
        void this.handleGameOver(roomId, disconnectedUserId, {
          score: current.gameState.get(disconnectedUserId)?.score ?? 0,
          lines: current.gameState.get(disconnectedUserId)?.lines ?? 0,
          duration: 0,
          reason: 'disconnect',
        });
      }, 10_000);
    }

    this.broadcastToRoom(roomId, {
      type: 'player_left',
      userId,
      participants: this.participantList(room),
      totalPlayers: room.participants.size,
    });

    if (room.participants.size === 0) {
      // Keep the authoritative room state across the lobby -> game view
      // transition (all clients disconnect and reconnect a moment later).
      if (room.phase === 'waiting' || room.phase === 'finished') {
        if (room.countdownTimer) clearTimeout(room.countdownTimer);
        this.rooms.delete(roomId);
      } else {
        // An active round with nobody connected: give clients a grace period to
        // reconnect before dropping the in-memory state.
        setTimeout(() => {
          const current = this.rooms.get(roomId);
          if (current === room && current.participants.size === 0) {
            if (current.countdownTimer) clearTimeout(current.countdownTimer);
            this.rooms.delete(roomId);
          }
        }, 60_000);
      }
    }
  }

  async handleMessage(roomId: string, userId: string, message: any, socket: WebSocket) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (!message || typeof message.type !== 'string') return;

    switch (message.type) {
      case 'ping':
        this.send(socket, { type: 'pong', pingId: message.pingId });
        break;

      case 'request_sync': {
        const participants = await this.loadParticipants(roomId);
        this.send(socket, this.buildSyncState(room, participants));
        break;
      }

      case 'start_game':
        if (!this.assertHost(room, userId, socket)) return;
        await this.startRound(room, userId, {});
        break;

      case 'pause_game':
        if (!this.assertHost(room, userId, socket)) return;
        if (room.phase !== 'playing') return;
        this.setPhase(room, 'paused');
        break;

      case 'resume_game':
        if (!this.assertHost(room, userId, socket)) return;
        if (room.phase === 'paused') this.setPhase(room, 'playing');
        break;

      case 'game_state_update':
        if (room.phase !== 'playing') return;
        room.gameState.set(userId, { ...(room.gameState.get(userId) || {}), ...message.data });
        this.broadcastToRoom(roomId, {
          type: 'opponent_state_update',
          userId,
          data: room.gameState.get(userId),
        }, userId);
        break;

      case 'team_state_update':
        if (room.phase !== 'playing' || !room.teamMode) return;
        room.gameState.set(userId, { ...(room.gameState.get(userId) || {}), ...message.data });
        this.updateTeamStats(roomId);
        this.broadcastToRoom(roomId, {
          type: 'team_state_update',
          userId,
          data: room.gameState.get(userId),
          compressed: message.compressed,
        }, userId);
        break;

      case 'attack':
        if (room.phase !== 'playing') return;
        this.handleAttack(roomId, userId, message.data);
        break;

      case 'team_attack':
        if (room.phase !== 'playing') return;
        this.handleTeamAttack(roomId, userId, message.data);
        break;

      case 'game_over':
        if (room.phase !== 'playing') return;
        await this.handleGameOver(roomId, userId, message.data);
        break;

      case 'team_member_eliminated':
        if (room.phase !== 'playing') return;
        await this.handleTeamMemberEliminated(roomId, userId, message.data);
        break;

      case 'replay_data':
        await this.saveReplayData(roomId, userId, message.data);
        break;

      case 'leave_room':
        this.leaveRoom(roomId, userId);
        break;
    }
  }

  private assertHost(room: BattleRoom, userId: string, socket: WebSocket) {
    if (room.hostId !== userId) {
      this.send(socket, { type: 'error', code: 'not_host', message: 'Only the room host can control the match' });
      return false;
    }
    return true;
  }

  private setPhase(room: BattleRoom, phase: RoomPhase) {
    if (room.phase === phase) return;
    const previous = room.phase;
    room.phase = phase;
    this.broadcastToRoom(room.id, {
      type: 'phase_change',
      phase,
      previousPhase: previous,
      round: room.round,
      seed: room.seed,
      countdownEndsAt: room.countdownEndsAt,
    });
  }

  private async startRound(room: BattleRoom, userId: string, opts: { auto?: boolean }) {
    if (room.hostId !== userId && !opts.auto) return;
    if (room.phase !== 'waiting' && room.phase !== 'round_over') return;
    if (room.participants.size < 2) return;

    // Non-auto starts require all connected participants to be ready (score=1).
    // The lobby DB flag is the user's own ready toggle; the server verifies it.
    if (!opts.auto) {
      const participants = await this.loadParticipants(room.id);
      const connected = new Set(room.participants.keys());
      const readyCount = participants.filter(p => p.ready && connected.has(p.id)).length;
      if (readyCount < 2) {
        this.broadcastToRoom(room.id, { type: 'error', code: 'not_ready', message: 'All players must be ready' });
        return;
      }
    }

    if (room.teamMode) {
      const teams = new Set([...room.participants.keys()].map(id => room.teams?.get(id)));
      if (!teams.has('A') || !teams.has('B')) return;
    }

    room.round += 1;
    room.currentMatch = room.round;
    room.seed = `game-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    room.countdownEndsAt = Date.now() + COUNTDOWN_MS;
    room.hasRecordedResult = false;

    // Reset per-round state.
    for (const id of room.participants.keys()) {
      room.gameState.set(id, { alive: true, score: 0, lines: 0, level: 1, apm: 0, pps: 0 });
    }
    this.updateTeamStats(room.id);

    await this.supabase
      .from('battle_rooms')
      .update({ status: 'playing', started_at: new Date().toISOString() })
      .eq('id', room.id);

    room.phase = 'countdown';
    this.broadcastToRoom(room.id, {
      type: 'game_start',
      phase: 'countdown',
      round: room.round,
      currentMatch: room.round,
      seed: room.seed,
      countdown: COUNTDOWN_MS / 1000,
      countdownEndsAt: room.countdownEndsAt,
      startsAt: room.countdownEndsAt,
      syncTime: Date.now(),
      customSettings: room.customSettings,
      mode: room.mode,
      teamMode: room.teamMode,
      hostId: room.hostId,
      participants: this.participantList(room),
      scores: Object.fromEntries(room.scores),
    });

    if (room.countdownTimer) clearTimeout(room.countdownTimer);
    const roundAtSchedule = room.round;
    room.countdownTimer = setTimeout(() => {
      const current = this.rooms.get(room.id);
      if (!current || current.round !== roundAtSchedule || current.phase !== 'countdown') return;
      if (current.participants.size < 2) {
        current.phase = 'waiting';
        current.countdownEndsAt = null;
        this.broadcastToRoom(current.id, { type: 'phase_change', phase: 'waiting' });
        return;
      }
      current.phase = 'playing';
      this.broadcastToRoom(current.id, {
        type: 'phase_change',
        phase: 'playing',
        previousPhase: 'countdown',
        round: current.round,
        seed: current.seed,
        startedAt: Date.now(),
      });
    }, COUNTDOWN_MS) as unknown as number;
  }

  handleAttack(roomId: string, fromUserId: string, attackData: any) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    const lines = Number(attackData?.lines);
    if (!Number.isFinite(lines) || lines <= 0 || lines > 40) return;

    let targetUserId: string | undefined;
    if (room.mode === 'versus') {
      targetUserId = [...room.participants.keys()].find(id => id !== fromUserId);
    } else {
      const alivePlayers = [...room.participants.keys()].filter(
        id => id !== fromUserId && room.gameState.get(id)?.alive !== false,
      );
      if (alivePlayers.length === 0) return;
      targetUserId = alivePlayers[Math.floor(Math.random() * alivePlayers.length)];
    }

    if (!targetUserId) return;
    this.send(room.participants.get(targetUserId), {
      type: 'receive_attack',
      data: { lines },
      from: fromUserId,
    });
  }

  handleTeamAttack(roomId: string, fromUserId: string, attackData: any) {
    const room = this.rooms.get(roomId);
    if (!room || !room.teamMode) return;

    const fromTeam = room.teams?.get(fromUserId);
    if (!fromTeam) return;

    const rawLines = Number(attackData?.lines);
    if (!Number.isFinite(rawLines) || rawLines <= 0 || rawLines > 40) return;

    const opponentTeam = fromTeam === 'A' ? 'B' : 'A';
    const opponentPlayers = [...room.participants.keys()].filter(
      id => room.teams?.get(id) === opponentTeam && room.gameState.get(id)?.alive !== false,
    );
    if (opponentPlayers.length === 0) return;

    const strategy = attackData?.strategy || attackData?.targetStrategy || 'focus';
    let targets: string[] = [];
    switch (strategy) {
      case 'focus': {
        const highestAPM = opponentPlayers.reduce((highest, playerId) => {
          const playerAPM = room.gameState.get(playerId)?.apm || 0;
          const currentHighestAPM = room.gameState.get(highest)?.apm || 0;
          return playerAPM > currentHighestAPM ? playerId : highest;
        }, opponentPlayers[0]);
        targets = [highestAPM];
        break;
      }
      case 'random':
        targets = [opponentPlayers[Math.floor(Math.random() * opponentPlayers.length)]];
        break;
      case 'even':
      default:
        targets = opponentPlayers;
        break;
    }

    const linesPerTarget = strategy === 'even'
      ? Math.max(1, Math.floor(rawLines / targets.length))
      : rawLines;

    targets.forEach(targetId => {
      this.send(room.participants.get(targetId), {
        type: 'receive_team_attack',
        data: { lines: linesPerTarget, fromTeam, fromUserId, strategy },
      });
    });
  }

  updateTeamStats(roomId: string) {
    const room = this.rooms.get(roomId);
    if (!room || !room.teamMode || !room.teamStats) return;

    (['A', 'B'] as const).forEach(team => {
      const teamPlayers = [...room.participants.keys()].filter(id => room.teams?.get(id) === team);
      const aliveCount = teamPlayers.filter(id => room.gameState.get(id)?.alive !== false).length;
      const totalScore = teamPlayers.reduce((sum, id) => sum + Number(room.gameState.get(id)?.score || 0), 0);
      const avgAPM = teamPlayers.length > 0
        ? teamPlayers.reduce((sum, id) => sum + Number(room.gameState.get(id)?.apm || 0), 0) / teamPlayers.length
        : 0;
      room.teamStats!.set(team, { alive: aliveCount, totalScore, avgAPM });
    });
  }

  async handleTeamMemberEliminated(roomId: string, userId: string, gameData: any) {
    const room = this.rooms.get(roomId);
    if (!room || !room.teamMode) return;

    const userState = room.gameState.get(userId) || {};
    if (userState.alive === false) return;
    userState.alive = false;
    userState.score = Number(gameData?.score ?? gameData?.finalScore ?? userState.score ?? 0);
    userState.lines = Number(gameData?.lines ?? gameData?.finalLines ?? userState.lines ?? 0);
    room.gameState.set(userId, userState);

    this.updateTeamStats(roomId);

    const teamAAlive = room.teamStats?.get('A')?.alive || 0;
    const teamBAlive = room.teamStats?.get('B')?.alive || 0;

    if (teamAAlive === 0 || teamBAlive === 0) {
      const winningTeam = teamAAlive > 0 ? 'A' : 'B';
      await this.endTeamMatch(roomId, winningTeam);
    } else {
      this.broadcastToRoom(roomId, {
        type: 'team_member_eliminated',
        userId,
        remainingA: teamAAlive,
        remainingB: teamBAlive,
        participants: this.participantList(room),
      });
    }
  }

  async handleGameOver(roomId: string, userId: string, gameData: any) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    if (room.teamMode) {
      return this.handleTeamMemberEliminated(roomId, userId, gameData);
    }
    if (room.hasRecordedResult) return;

    const userState = room.gameState.get(userId) || {};
    if (userState.alive === false) return;
    const score = Number(gameData?.score ?? userState.score ?? 0) || 0;
    const lines = Number(gameData?.lines ?? userState.lines ?? 0) || 0;
    const durationMs = Number(gameData?.duration ?? 0) || 0;
    const attackSent = Number(gameData?.attackSent ?? 0) || 0;
    const attackReceived = Number(gameData?.attackReceived ?? 0) || 0;

    userState.alive = false;
    userState.finalScore = score;
    userState.lines = lines;
    room.gameState.set(userId, userState);

    if (room.mode === 'versus') {
      room.hasRecordedResult = true;
      const opponentId = [...room.participants.keys()].find(id => id !== userId);
      if (!opponentId) {
        this.setPhase(room, 'finished');
        return;
      }
      const winnerScore = Number(room.gameState.get(opponentId)?.score || 0);
      room.scores.set(opponentId, (room.scores.get(opponentId) || 0) + 1);
      const opponentScore = room.scores.get(opponentId) || 0;
      const userScore = room.scores.get(userId) || 0;

      await this.recordBattleResult(roomId, room.currentMatch, opponentId, userId, winnerScore, score, {
        durationSeconds: Math.floor(durationMs / 1000),
        attackSent,
        attackReceived,
        linesCleared: lines,
      });

      // Ranked rooms (created by ranked-matchmaking) additionally log the
      // per-game record and drive the ranked match series.
      const rankedMatchId = await this.resolveRankedMatchId(room);
      if (rankedMatchId) {
        await this.recordRankedGame(room, rankedMatchId, opponentId, userId, {
          winnerScore,
          loserScore: score,
          winnerLines: Number(room.gameState.get(opponentId)?.lines || 0),
          loserLines: lines,
          durationMs,
        });
      }

      const matchOver = opponentScore >= MAX_ROUNDS_TO_WIN || userScore >= MAX_ROUNDS_TO_WIN;
      if (matchOver) {
        await this.endMatch(roomId, opponentScore >= MAX_ROUNDS_TO_WIN ? opponentId : userId);
      } else {
        room.phase = 'round_over';
        this.broadcastToRoom(roomId, {
          type: 'round_result',
          round: room.currentMatch,
          winner: opponentId,
          loser: userId,
          scores: Object.fromEntries(room.scores),
          nextMatch: room.currentMatch + 1,
          finalScores: Object.fromEntries(room.scores),
          stats: { score, lines, durationMs },
          participants: this.participantList(room),
        });
      }
    } else {
      // Battle royale: each elimination is reported as it happens; the match
      // ends once a single player remains. hasRecordedResult is intentionally
      // not set here so later eliminations are processed too.
      const alivePlayers = [...room.participants.keys()].filter(
        id => room.gameState.get(id)?.alive !== false,
      );

      if (alivePlayers.length <= 1) {
        const winner = alivePlayers[0];
        if (winner) {
          room.scores.set(winner, (room.scores.get(winner) || 0) + 1);
        }
        await this.endMatch(roomId, winner);
      } else {
        this.broadcastToRoom(roomId, {
          type: 'player_eliminated',
          eliminatedPlayer: userId,
          remainingPlayers: alivePlayers.length,
          participants: this.participantList(room),
        });
      }
    }
  }

  private async recordBattleResult(
    roomId: string,
    matchNumber: number,
    winnerId: string,
    loserId: string,
    winnerScore: number,
    loserScore: number,
    extra: { durationSeconds: number; attackSent: number; attackReceived: number; linesCleared: number },
  ) {
    const { error } = await this.supabase.from('battle_records').insert({
      room_id: roomId,
      match_number: matchNumber,
      winner_id: winnerId,
      loser_id: loserId,
      winner_score: winnerScore,
      loser_score: loserScore,
      duration_seconds: extra.durationSeconds,
      attack_sent: extra.attackSent,
      attack_received: extra.attackReceived,
      lines_cleared: extra.linesCleared,
    });
    if (error) console.error('[battle-ws] recordBattleResult failed:', error);
  }

  private async recordRankedGame(
    room: BattleRoom,
    matchId: string,
    winnerId: string,
    loserId: string,
    stats: {
      winnerScore: number;
      loserScore: number;
      winnerLines: number;
      loserLines: number;
      durationMs: number;
    },
  ) {
    try {
      const { data: match } = await this.supabase
        .from('ranked_matches')
        .select('id, player1_id, player2_id, player1_wins, player2_wins, current_game, best_of, season_id, status')
        .eq('id', matchId)
        .maybeSingle();
      if (!match || match.status === 'finished') return;

      const winnerWins = Number(match[winnerId === match.player1_id ? 'player1_wins' : 'player2_wins'] || 0) + 1;
      await this.supabase.from('match_games').insert({
        match_id: matchId,
        game_number: Number(match.current_game) || 1,
        winner_id: winnerId,
        loser_id: loserId,
        winner_score: stats.winnerScore,
        loser_score: stats.loserScore,
        winner_lines: stats.winnerLines,
        loser_lines: stats.loserLines,
        duration_seconds: Math.floor(stats.durationMs / 1000),
        game_seed: room.seed || `ranked-${matchId}-${match.current_game}`,
      });

      const bestOf = Number(match.best_of) || 5;
      const winsNeeded = Math.floor(bestOf / 2) + 1;
      const bothWins = { player1_wins: Number(match.player1_wins) || 0, player2_wins: Number(match.player2_wins) || 0 };
      if (winnerId === match.player1_id) bothWins.player1_wins = winnerWins;
      else bothWins.player2_wins = winnerWins;

      const seriesOver = bothWins.player1_wins >= winsNeeded || bothWins.player2_wins >= winsNeeded;
      await this.supabase
        .from('ranked_matches')
        .update({
          ...bothWins,
          current_game: (Number(match.current_game) || 1) + 1,
          ...(seriesOver ? {
            status: 'finished',
            winner_id: bothWins.player1_wins >= winsNeeded ? match.player1_id : match.player2_id,
            finished_at: new Date().toISOString(),
          } : {}),
        })
        .eq('id', matchId);

      if (seriesOver && match.season_id) {
        const seriesWinner = bothWins.player1_wins >= winsNeeded ? match.player1_id : match.player2_id;
        const seriesLoser = seriesWinner === match.player1_id ? match.player2_id : match.player1_id;
        await this.updateGlickoRatings(match.season_id, seriesWinner, seriesLoser);
      }
    } catch (err) {
      console.error('[battle-ws] recordRankedGame failed:', err);
    }
  }

  private async resolveRankedMatchId(room: BattleRoom): Promise<string | null> {
    if (room.rankedMatchId) return room.rankedMatchId;
    if (!room.customSettings?.ranked) return null;
    const { data } = await this.supabase
      .from('ranked_matches')
      .select('id')
      .eq('room_id', room.id)
      .maybeSingle();
    if (data?.id) room.rankedMatchId = data.id;
    return room.rankedMatchId || null;
  }

  private async updateGlickoRatings(seasonId: string, winnerId: string, loserId: string) {
    const load = async (userId: string): Promise<Glicko2Rating> => {
      const { data } = await this.supabase
        .from('league_rankings')
        .select('rating, rating_deviation, volatility')
        .eq('season_id', seasonId)
        .eq('user_id', userId)
        .maybeSingle();
      if (!data) return Glicko2Calculator.getInitialRating();
      return {
        rating: Number(data.rating ?? 1500),
        ratingDeviation: Number(data.rating_deviation ?? 350),
        volatility: Number(data.volatility ?? 0.06),
      };
    };
    const winnerRating = await load(winnerId);
    const loserRating = await load(loserId);
    const newWinner = Glicko2Calculator.calculate(winnerRating, loserRating, 1);
    const newLoser = Glicko2Calculator.calculate(loserRating, winnerRating, 0);

    const tierFor = (rating: number): string => {
      if (rating >= 2400) return 'master';
      if (rating >= 2000) return 'diamond';
      if (rating >= 1750) return 'platinum';
      if (rating >= 1500) return 'gold';
      if (rating >= 1250) return 'silver';
      return 'bronze';
    };

    const upsert = async (userId: string, next: Glicko2Rating, won: boolean, prev: Glicko2Rating) => {
      const newRating = Math.round(next.rating);
      const { data: existing } = await this.supabase
        .from('league_rankings')
        .select('games_played, games_won, games_lost, peak_rating, matches_played')
        .eq('season_id', seasonId)
        .eq('user_id', userId)
        .maybeSingle();
      await this.supabase.from('league_rankings').upsert({
        season_id: seasonId,
        user_id: userId,
        rating: newRating,
        rating_deviation: Math.round(next.ratingDeviation),
        volatility: next.volatility,
        elo_rating: newRating,
        peak_rating: Math.max(newRating, Number(existing?.peak_rating ?? 0), Math.round(prev.rating)),
        games_played: Number(existing?.games_played ?? 0) + 1,
        matches_played: Number(existing?.matches_played ?? 0) + 1,
        games_won: Number(existing?.games_won ?? 0) + (won ? 1 : 0),
        games_lost: Number(existing?.games_lost ?? 0) + (won ? 0 : 1),
        rank_tier: tierFor(newRating),
        provisional: Boolean(Glicko2Calculator.isProvisional(next)),
        last_played_at: new Date().toISOString(),
      }, { onConflict: 'season_id,user_id' });
    };

    await upsert(winnerId, newWinner, true, winnerRating);
    await upsert(loserId, newLoser, false, loserRating);
  }

  async endMatch(roomId: string, winnerId?: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    room.phase = 'finished';
    room.hasRecordedResult = true;

    await this.supabase
      .from('battle_rooms')
      .update({ status: 'finished', finished_at: new Date().toISOString() })
      .eq('id', roomId);

    if (room.mode === 'league' && winnerId) {
      const loserId = [...room.participants.keys()].find(id => id !== winnerId);
      if (loserId) await this.updateLeagueRankings(winnerId, loserId);
    }

    this.broadcastToRoom(roomId, {
      type: 'match_ended',
      winner: winnerId || null,
      finalScores: Object.fromEntries(room.scores),
      participants: this.participantList(room),
    });

    // Give clients time to receive the result before releasing the room.
    setTimeout(() => {
      if (this.rooms.get(roomId) === room) this.rooms.delete(roomId);
    }, 30000);
  }

  async endTeamMatch(roomId: string, winningTeam: 'A' | 'B') {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.phase === 'finished') return;

    room.phase = 'finished';
    room.hasRecordedResult = true;

    await this.supabase
      .from('battle_rooms')
      .update({ status: 'finished', finished_at: new Date().toISOString() })
      .eq('id', roomId);

    const winningPlayers = [...room.participants.keys()].filter(id => room.teams?.get(id) === winningTeam);
    const losingPlayers = [...room.participants.keys()].filter(id => room.teams?.get(id) !== winningTeam);

    for (const winnerId of winningPlayers) {
      for (const loserId of losingPlayers) {
        await this.recordBattleResult(
          roomId,
          room.currentMatch,
          winnerId,
          loserId,
          Number(room.gameState.get(winnerId)?.score || 0),
          Number(room.gameState.get(loserId)?.score || 0),
          { durationSeconds: 0, attackSent: 0, attackReceived: 0, linesCleared: 0 },
        );
      }
    }

    this.broadcastToRoom(roomId, {
      type: 'team_victory',
      winningTeam,
      teamStats: Object.fromEntries(room.teamStats || []),
      participants: this.participantList(room),
    });

    setTimeout(() => {
      if (this.rooms.get(roomId) === room) this.rooms.delete(roomId);
    }, 30000);
  }

  async updateLeagueRankings(winnerId: string, loserId: string) {
    const { data: currentSeason } = await this.supabase
      .from('league_seasons')
      .select('*')
      .eq('status', 'active')
      .maybeSingle();
    if (!currentSeason) return;

    await this.supabase.rpc('update_league_ranking', {
      p_season_id: currentSeason.id,
      p_user_id: winnerId,
      p_won: true,
    });
    await this.supabase.rpc('update_league_ranking', {
      p_season_id: currentSeason.id,
      p_user_id: loserId,
      p_won: false,
    });
  }

  async saveReplayData(roomId: string, userId: string, replayData: any) {
    try {
      await this.supabase.from('game_replays').insert({
        user_id: userId,
        room_id: roomId,
        game_mode: replayData?.gameMode || 'multiplayer',
        final_score: Number(replayData?.finalScore) || 0,
        final_lines: Number(replayData?.finalLines) || 0,
        duration: Number(replayData?.duration) || 0,
        pps: Number(replayData?.pps) || 0,
        apm: Number(replayData?.apm) || 0,
        replay_data: replayData?.actions || [],
        metadata: { gameSettings: replayData?.gameSettings, timestamp: new Date().toISOString() },
      });
    } catch (error) {
      console.error('[battle-ws] saveReplayData failed:', error);
    }
  }

  broadcastToRoom(roomId: string, message: any, excludeUserId?: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    const messageStr = JSON.stringify(message);
    room.participants.forEach((socket, id) => {
      if (id !== excludeUserId) this.send(socket, message);
    });
    if (!message.type?.includes('private')) {
      room.spectators.forEach(socket => this.send(socket, message));
    }
  }
}

const battleManager = new BattleManager();

serve(async (req) => {
  const upgrade = req.headers.get('upgrade') || '';
  if (upgrade.toLowerCase() !== 'websocket') {
    return new Response('Expected WebSocket connection', { status: 426 });
  }

  const url = new URL(req.url);
  const roomId = url.searchParams.get('roomId');
  const spectator = url.searchParams.get('spectator') === 'true';
  if (!roomId) {
    return new Response('Missing roomId', { status: 400 });
  }

  if (!/^[0-9a-f-]{36}$/i.test(roomId)) {
    return new Response('Invalid room id', { status: 400 });
  }

  const { socket, response } = Deno.upgradeWebSocket(req);
  let authedUser: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null = null;
  let joined = false;
  const authDeadline = Date.now() + 15_000;

  const tryJoin = async (user: NonNullable<typeof authedUser>) => {
    if (joined) return;
    joined = true;
    try {
      const ok = await battleManager.joinRoom(roomId, user.id, socket, {
        spectator,
        username: (user.user_metadata as any)?.username || user.email?.split('@')[0] || 'Player',
      });
      if (!ok) socket.close(4003, 'Failed to join room');
    } catch (err) {
      console.error('[battle-ws] join failed:', err);
      try { socket.close(1011, 'Join error'); } catch { /* ignore */ }
    }
  };

  socket.onopen = () => {
    battleManager.send(socket, { type: 'auth_required' });
  };

  socket.onmessage = async (event) => {
    try {
      const message = JSON.parse(event.data);
      if (!authedUser) {
        if (Date.now() > authDeadline) {
          socket.close(4001, 'Auth timeout');
          return;
        }
        if (message.type !== 'auth' || typeof message.access_token !== 'string' || !message.access_token.trim()) {
          socket.close(4001, 'Auth required');
          return;
        }
        const { data: userData, error: userError } = await battleManager.supabase.auth.getUser(
          message.access_token.trim(),
        );
        if (userError || !userData?.user) {
          socket.close(4001, 'Invalid access token');
          return;
        }
        try {
          await assertUserNotBanned(battleManager.supabase, userData.user.id);
        } catch (banErr) {
          const msg = banErr instanceof HttpError ? banErr.message : 'Account is banned';
          battleManager.send(socket, { type: 'error', code: 'account_banned', message: msg });
          socket.close(4003, msg.slice(0, 120));
          return;
        }
        authedUser = userData.user;
        battleManager.send(socket, { type: 'auth_ok' });
        await tryJoin(authedUser);
        return;
      }
    } catch (err) {
      console.error('[battle-ws] auth handshake failed:', err);
      try { socket.close(1011, 'Auth error'); } catch { /* ignore */ }
    }
  };

  return response;
});
