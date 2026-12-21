import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { stepBotAction } from '../shared/bot.js';
import {
  pickBotReactions,
  pickNextBotPersonality,
  takeReactionSnapshot,
  type ReactionSnapshot,
} from '../shared/botPersonalities.js';
import {
  addPlayerToLobby,
  advanceAfterTrickComplete,
  buildClientGameView,
  chooseTrumpSuit,
  createInitialGameState,
  handSeatToBot,
  isBotDriven,
  markReadyForNextRound,
  movePlayerSeat,
  playCard,
  reclaimSeat,
  removePlayerFromLobby,
  resolveDeepOneChoice,
  resolveGraveRobberSwap,
  resolveNarratorAdjustment,
  returnToLobby,
  setBotPersonality,
  startGame,
  submitPrediction,
  submitPuppeteerPass,
  updateSettings,
} from '../shared/engine.js';
import { ClientMessage, ServerMessage } from '../shared/protocol.js';
import { GameState } from '../shared/types.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const TRICK_PAUSE_MS = 2650;
const REACTION_DELAY_MIN_MS = 350;
const REACTION_DELAY_SPREAD_MS = 900;

interface ManagedRoom {
  state: GameState;
  /** playerId -> private session token */
  tokensByPlayerId: Map<string, string>;
  /** playerId -> active WebSocket connections */
  socketsByPlayerId: Map<string, Set<WebSocket>>;
  updatedAt: number;
  botTimer: NodeJS.Timeout | null;
  trickTimer: NodeJS.Timeout | null;
  /** Bot reactions waiting to be shown */
  reactionTimers: Set<NodeJS.Timeout>;
  /** What the table looked like at the last commit, to notice what bots may react to */
  reactionSnapshot: ReactionSnapshot;
}

interface SocketContext {
  roomCode: string | null;
  playerId: string | null;
}

interface PersistedRoomSnapshot {
  state: GameState;
  tokens: Record<string, string>;
  updatedAt: number;
}

export class RoomManager {
  private rooms = new Map<string, ManagedRoom>();
  private socketContexts = new WeakMap<WebSocket, SocketContext>();
  private persistenceFile: string | null;
  private saveTimer: NodeJS.Timeout | null = null;
  private cleanupInterval: NodeJS.Timeout;

  constructor(options?: { dataDir?: string | null }) {
    const dir = options?.dataDir === undefined ? path.resolve('data') : options.dataDir;
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      this.persistenceFile = path.join(dir, 'rooms.json');
      this.loadFromDisk();
    } else {
      this.persistenceFile = null;
    }

    this.cleanupInterval = setInterval(() => this.cleanupStaleRooms(), 15 * 60 * 1000);
    this.cleanupInterval.unref?.();
  }

  public destroy(): void {
    clearInterval(this.cleanupInterval);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    for (const room of this.rooms.values()) {
      this.clearRoomTimers(room);
    }
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public getPublicRoomSummary(rawCode: string): {
    exists: boolean;
    roomCode?: string;
    phase?: string;
    playerCount?: number;
  } {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return { exists: false };
    return {
      exists: true,
      roomCode: room.state.roomCode,
      phase: room.state.phase,
      playerCount: room.state.players.length,
    };
  }

  public handleConnection(ws: WebSocket): void {
    this.socketContexts.set(ws, { roomCode: null, playerId: null });

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as ClientMessage;
        this.handleMessage(ws, parsed);
      } catch (err) {
        this.send(ws, {
          type: 'error',
          message: err instanceof Error ? err.message : 'Invalid message.',
        });
      }
    });

    ws.on('close', () => {
      this.detachSocket(ws);
    });
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === 1 /* WebSocket.OPEN */) {
      ws.send(JSON.stringify(msg));
    }
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  private handleMessage(ws: WebSocket, msg: ClientMessage): void {
    switch (msg.type) {
      case 'create_room': {
        this.detachSocket(ws);
        const roomCode = this.generateRoomCode();
        const playerId = `p-${crypto.randomUUID().slice(0, 8)}`;
        const sessionToken = msg.sessionToken?.trim() || crypto.randomUUID();
        const playerName = this.sanitizeName(msg.name, 'Cultist 1');

        const state = createInitialGameState(roomCode, playerId, playerName);
        const room: ManagedRoom = {
          state,
          tokensByPlayerId: new Map([[playerId, sessionToken]]),
          socketsByPlayerId: new Map([[playerId, new Set([ws])]]),
          updatedAt: Date.now(),
          botTimer: null,
          trickTimer: null,
          reactionTimers: new Set(),
          reactionSnapshot: takeReactionSnapshot(state),
        };

        this.rooms.set(roomCode, room);
        this.socketContexts.set(ws, { roomCode, playerId });

        this.send(ws, {
          type: 'session_established',
          roomCode,
          playerId,
          sessionToken,
        });
        this.broadcastRoom(room);
        this.scheduleSave();
        return;
      }

      case 'join_room': {
        const roomCode = msg.roomCode.trim().toUpperCase();
        const room = this.rooms.get(roomCode);
        if (!room) {
          throw new Error(`Room "${roomCode}" was not found.`);
        }

        // Check if sessionToken already belongs to a seat in this room
        if (msg.sessionToken) {
          const existingPlayerId = this.findPlayerByToken(room, msg.sessionToken);
          if (existingPlayerId) {
            this.attachSocketToPlayer(ws, room, existingPlayerId, msg.sessionToken);
            return;
          }
        }

        this.detachSocket(ws);
        const playerId = `p-${crypto.randomUUID().slice(0, 8)}`;
        const sessionToken = msg.sessionToken?.trim() || crypto.randomUUID();
        const playerName = this.sanitizeName(
          msg.name,
          `Cultist ${room.state.players.length + 1}`
        );

        addPlayerToLobby(room.state, playerId, playerName, false);
        room.tokensByPlayerId.set(playerId, sessionToken);
        this.attachSocketToPlayer(ws, room, playerId, sessionToken);
        return;
      }

      case 'reconnect_room': {
        const roomCode = msg.roomCode.trim().toUpperCase();
        const room = this.rooms.get(roomCode);
        if (!room) {
          throw new Error(`Room "${roomCode}" is no longer active.`);
        }
        const playerId = this.findPlayerByToken(room, msg.sessionToken);
        if (!playerId) {
          throw new Error('Could not restore your seat in this room.');
        }
        this.attachSocketToPlayer(ws, room, playerId, msg.sessionToken);
        return;
      }

      case 'leave_room': {
        const ctx = this.socketContexts.get(ws);
        if (ctx?.roomCode && ctx.playerId) {
          const room = this.rooms.get(ctx.roomCode);
          if (room && room.state.phase === 'lobby') {
            removePlayerFromLobby(room.state, ctx.playerId);
            room.tokensByPlayerId.delete(ctx.playerId);
            room.socketsByPlayerId.delete(ctx.playerId);
            this.socketContexts.set(ws, { roomCode: null, playerId: null });
            if (room.state.players.every((p) => p.isBot)) {
              this.deleteRoom(room.state.roomCode);
            } else {
              this.broadcastRoom(room);
            }
            this.scheduleSave();
            this.send(ws, { type: 'left_room' });
            return;
          }
        }
        this.detachSocket(ws);
        this.send(ws, { type: 'left_room' });
        return;
      }

      default:
        this.handleRoomAction(ws, msg);
    }
  }

  private handleRoomAction(
    ws: WebSocket,
    msg: Exclude<
      ClientMessage,
      | { type: 'create_room' }
      | { type: 'join_room' }
      | { type: 'reconnect_room' }
      | { type: 'leave_room' }
    >
  ): void {
    const ctx = this.socketContexts.get(ws);
    if (!ctx?.roomCode || !ctx.playerId) {
      throw new Error('You are not connected to a room.');
    }
    const room = this.rooms.get(ctx.roomCode);
    if (!room) {
      throw new Error('Room no longer exists.');
    }

    const { state } = room;
    const actorId = ctx.playerId;

    switch (msg.type) {
      case 'add_bot': {
        if (actorId !== state.hostId) {
          throw new Error('Only the host can add bots.');
        }
        const botId = `bot-${crypto.randomUUID().slice(0, 8)}`;
        const { name, personality } = pickNextBotPersonality(state.players);
        addPlayerToLobby(state, botId, name, true, personality);
        break;
      }

      case 'remove_player': {
        if (actorId !== state.hostId && actorId !== msg.playerId) {
          throw new Error('Only the host can remove other players.');
        }
        removePlayerFromLobby(state, msg.playerId);
        room.tokensByPlayerId.delete(msg.playerId);
        const targetSockets = room.socketsByPlayerId.get(msg.playerId);
        if (targetSockets) {
          for (const targetWs of targetSockets) {
            this.socketContexts.set(targetWs, { roomCode: null, playerId: null });
            this.send(targetWs, { type: 'left_room' });
          }
          room.socketsByPlayerId.delete(msg.playerId);
        }
        break;
      }

      case 'set_bot_personality': {
        if (typeof msg.playerId !== 'string' || typeof msg.personality !== 'string') {
          throw new Error('Invalid bot personality request.');
        }
        setBotPersonality(state, actorId, msg.playerId, msg.personality);
        break;
      }

      case 'move_player': {
        if (
          typeof msg.playerId !== 'string' ||
          (msg.direction !== -1 && msg.direction !== 1)
        ) {
          throw new Error('Invalid seat move request.');
        }
        movePlayerSeat(state, actorId, msg.playerId, msg.direction);
        break;
      }

      case 'hand_seat_to_bot': {
        if (typeof msg.playerId !== 'string') {
          throw new Error('Invalid player id.');
        }
        handSeatToBot(state, actorId, msg.playerId);
        break;
      }

      case 'update_settings': {
        updateSettings(state, actorId, msg.settings);
        break;
      }

      case 'start_game': {
        startGame(state, actorId);
        break;
      }

      case 'return_to_lobby': {
        this.clearRoomTimers(room);
        returnToLobby(state, actorId);
        break;
      }

      case 'choose_trump': {
        chooseTrumpSuit(state, actorId, msg.suit);
        break;
      }

      case 'resolve_deep_one': {
        resolveDeepOneChoice(state, actorId, msg.suit);
        break;
      }

      case 'submit_prediction': {
        submitPrediction(state, actorId, msg.prediction);
        break;
      }

      case 'play_card': {
        playCard(state, actorId, msg.cardId, msg.choice);
        break;
      }

      case 'resolve_narrator': {
        resolveNarratorAdjustment(state, actorId, msg.delta);
        break;
      }

      case 'submit_puppeteer_pass': {
        submitPuppeteerPass(state, actorId, msg.cardId);
        break;
      }

      case 'resolve_grave_robber': {
        resolveGraveRobberSwap(state, actorId, msg.handCardId, msg.trickCardId);
        break;
      }

      case 'skip_trick_wait': {
        if (state.phase === 'trick_complete') {
          if (room.trickTimer) {
            clearTimeout(room.trickTimer);
            room.trickTimer = null;
          }
          advanceAfterTrickComplete(state);
        }
        break;
      }

      case 'ready_next_round': {
        markReadyForNextRound(state, actorId, { forceByHost: Boolean(msg.force) });
        break;
      }

      case 'send_reaction': {
        const player = state.players.find((p) => p.id === actorId);
        if (!player) return;
        const safeEmoji = Array.from(msg.emoji.trim()).slice(0, 2).join('');
        if (!safeEmoji) return;
        this.broadcastMessage(room, {
          type: 'player_reaction',
          playerId: player.id,
          playerName: player.name,
          emoji: safeEmoji,
        });
        return;
      }
    }

    this.commit(room);
  }

  /** Publishes a changed room: clients, bot reactions, follow-up actions and persistence */
  private commit(room: ManagedRoom): void {
    room.updatedAt = Date.now();
    this.broadcastRoom(room);
    this.scheduleBotReactions(room);
    this.scheduleAutomatedTransitions(room);
    this.scheduleSave();
  }

  private scheduleBotReactions(room: ManagedRoom): void {
    const reactions = pickBotReactions(room.reactionSnapshot, room.state);
    room.reactionSnapshot = takeReactionSnapshot(room.state);

    for (const { playerId, playerName, emoji } of reactions) {
      const timer = setTimeout(
        () => {
          room.reactionTimers.delete(timer);
          this.broadcastMessage(room, { type: 'player_reaction', playerId, playerName, emoji });
        },
        REACTION_DELAY_MIN_MS + Math.random() * REACTION_DELAY_SPREAD_MS
      );
      room.reactionTimers.add(timer);
    }
  }

  private scheduleAutomatedTransitions(room: ManagedRoom): void {
    const { state } = room;

    // 1. Trick showcase pause before moving to next trick or round summary
    if (state.phase === 'trick_complete') {
      if (room.botTimer) {
        clearTimeout(room.botTimer);
        room.botTimer = null;
      }
      if (!room.trickTimer) {
        room.trickTimer = setTimeout(() => {
          room.trickTimer = null;
          if (room.state.phase === 'trick_complete') {
            advanceAfterTrickComplete(room.state);
            this.commit(room);
          }
        }, TRICK_PAUSE_MS);
      }
      return;
    }

    // 2. Check if a bot needs to act in the current phase
    if (this.doesBotNeedToAct(state)) {
      if (!room.botTimer) {
        const delayMs =
          state.phase === 'deep_one_trigger'
            ? Math.max(2200, state.settings.botDelayMs)
            : state.phase === 'predicting'
            ? Math.max(1150, state.settings.botDelayMs)
            : state.settings.botDelayMs;
        room.botTimer = setTimeout(() => {
          room.botTimer = null;
          try {
            const acted = stepBotAction(room.state);
            if (acted) {
              this.commit(room);
            }
          } catch (err) {
            console.error('Bot step error:', err);
          }
        }, delayMs);
      }
    } else if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  private doesBotNeedToAct(state: GameState): boolean {
    if (state.phase === 'resolving_puppeteer') {
      const effect = state.pendingEffects[0];
      if (!effect || effect.type !== 'puppeteer') return false;
      return state.players.some(
        (p) => isBotDriven(p) && !effect.selections[p.id] && p.hand.length > 0
      );
    }

    if (!state.activePlayerId) return false;
    const active = state.players.find((p) => p.id === state.activePlayerId);
    if (!active || !isBotDriven(active)) return false;

    return (
      state.phase === 'choosing_trump' ||
      state.phase === 'deep_one_trigger' ||
      state.phase === 'predicting' ||
      state.phase === 'playing' ||
      state.phase === 'resolving_narrator' ||
      state.phase === 'resolving_grave_robber'
    );
  }

  private attachSocketToPlayer(
    ws: WebSocket,
    room: ManagedRoom,
    playerId: string,
    sessionToken: string
  ): void {
    this.detachSocket(ws);
    let set = room.socketsByPlayerId.get(playerId);
    if (!set) {
      set = new Set();
      room.socketsByPlayerId.set(playerId, set);
    }
    set.add(ws);
    this.socketContexts.set(ws, { roomCode: room.state.roomCode, playerId });

    const player = room.state.players.find((p) => p.id === playerId);
    if (player) {
      player.connected = true;
      reclaimSeat(room.state, playerId);
    }

    room.updatedAt = Date.now();
    this.send(ws, {
      type: 'session_established',
      roomCode: room.state.roomCode,
      playerId,
      sessionToken,
    });
    this.broadcastRoom(room);
    this.scheduleAutomatedTransitions(room);
    this.scheduleSave();
  }

  private detachSocket(ws: WebSocket): void {
    const ctx = this.socketContexts.get(ws);
    if (!ctx?.roomCode || !ctx.playerId) return;

    const room = this.rooms.get(ctx.roomCode);
    if (room) {
      const set = room.socketsByPlayerId.get(ctx.playerId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          room.socketsByPlayerId.delete(ctx.playerId);
          const player = room.state.players.find((p) => p.id === ctx.playerId);
          if (player && !player.isBot) {
            player.connected = false;
            room.updatedAt = Date.now();
            this.broadcastRoom(room);
            this.scheduleSave();
          }
        }
      }
    }

    this.socketContexts.set(ws, { roomCode: null, playerId: null });
  }

  private findPlayerByToken(room: ManagedRoom, token: string): string | null {
    for (const [pid, stored] of room.tokensByPlayerId.entries()) {
      if (stored === token && room.state.players.some((p) => p.id === pid)) {
        return pid;
      }
    }
    return null;
  }

  private broadcastRoom(room: ManagedRoom): void {
    for (const [playerId, sockets] of room.socketsByPlayerId.entries()) {
      if (sockets.size === 0) continue;
      const view = buildClientGameView(room.state, playerId);
      const payload = JSON.stringify({ type: 'game_state', view } satisfies ServerMessage);
      for (const ws of sockets) {
        if (ws.readyState === 1) {
          ws.send(payload);
        }
      }
    }
  }

  private broadcastMessage(room: ManagedRoom, msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const sockets of room.socketsByPlayerId.values()) {
      for (const ws of sockets) {
        if (ws.readyState === 1) {
          ws.send(payload);
        }
      }
    }
  }

  private clearRoomTimers(room: ManagedRoom): void {
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
    if (room.trickTimer) {
      clearTimeout(room.trickTimer);
      room.trickTimer = null;
    }
    for (const timer of room.reactionTimers) clearTimeout(timer);
    room.reactionTimers.clear();
  }

  private deleteRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    this.clearRoomTimers(room);
    this.rooms.delete(roomCode);
  }

  private sanitizeName(raw: string, fallback: string): string {
    const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 22);
    return cleaned || fallback;
  }

  private cleanupStaleRooms(): void {
    const now = Date.now();
    let removed = false;
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.updatedAt > ROOM_TTL_MS && room.socketsByPlayerId.size === 0) {
        this.deleteRoom(code);
        removed = true;
      }
    }
    if (removed) {
      this.scheduleSave();
    }
  }

  private scheduleSave(): void {
    if (!this.persistenceFile) return;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveToDisk();
    }, 250);
    this.saveTimer.unref?.();
  }

  private saveToDisk(): void {
    if (!this.persistenceFile) return;
    try {
      const snapshots: PersistedRoomSnapshot[] = [];
      for (const room of this.rooms.values()) {
        snapshots.push({
          state: room.state,
          tokens: Object.fromEntries(room.tokensByPlayerId.entries()),
          updatedAt: room.updatedAt,
        });
      }
      const tmp = `${this.persistenceFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshots), 'utf8');
      fs.renameSync(tmp, this.persistenceFile);
    } catch (err) {
      console.error('Failed to persist room state:', err);
    }
  }

  private loadFromDisk(): void {
    if (!this.persistenceFile || !fs.existsSync(this.persistenceFile)) return;
    try {
      const raw = fs.readFileSync(this.persistenceFile, 'utf8');
      const snapshots = JSON.parse(raw) as PersistedRoomSnapshot[];
      const now = Date.now();
      for (const snap of snapshots) {
        if (now - snap.updatedAt > ROOM_TTL_MS) continue;
        snap.state.roundTricks = snap.state.roundTricks ?? [];
        snap.state.deepOneSwap = snap.state.deepOneSwap ?? null;
        for (const p of snap.state.players) {
          p.connected = p.isBot;
          p.botControlled = p.botControlled ?? false;
          p.dynamitedWins = p.dynamitedWins ?? 0;
        }
        const room: ManagedRoom = {
          state: snap.state,
          tokensByPlayerId: new Map(Object.entries(snap.tokens)),
          socketsByPlayerId: new Map(),
          updatedAt: snap.updatedAt,
          botTimer: null,
          trickTimer: null,
          reactionTimers: new Set(),
          reactionSnapshot: takeReactionSnapshot(snap.state),
        };
        this.rooms.set(snap.state.roomCode, room);
        this.scheduleAutomatedTransitions(room);
      }
    } catch (err) {
      console.error('Failed to restore persisted rooms:', err);
    }
  }
}
