import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startNecronomiconServer, type ServerInstance } from '../src/server/index.js';
import { BOT_PERSONALITIES, describeBot } from '../src/shared/botPersonalities.js';
import {
  addPlayerToLobby,
  createInitialGameState,
  movePlayerSeat,
  setBotPersonality,
  startGame,
  updateSettings,
} from '../src/shared/engine.js';
import { ClientMessage, ServerMessage } from '../src/shared/protocol.js';
import { BotPersonalityId, ClientGameView } from '../src/shared/types.js';

function makeLobby() {
  const state = createInitialGameState('TEST', 'p1', 'Henry');
  addPlayerToLobby(state, 'p2', 'Anya');
  addPlayerToLobby(state, 'bot-a', BOT_PERSONALITIES.abdul.name, true, 'abdul');
  addPlayerToLobby(state, 'bot-b', BOT_PERSONALITIES.lavinia.name, true, 'lavinia');
  return state;
}

const seatOrder = (state: { players: { id: string }[] }) => state.players.map((p) => p.id);

describe('Lobby: bot speed', () => {
  it('lets only the host set the bot delay and keeps it between 200 and 3000 ms', () => {
    const state = makeLobby();
    expect(state.settings.botDelayMs).toBe(850);

    updateSettings(state, 'p1', { botDelayMs: 1500 });
    expect(state.settings.botDelayMs).toBe(1500);

    updateSettings(state, 'p1', { botDelayMs: 5 });
    expect(state.settings.botDelayMs).toBe(200);

    updateSettings(state, 'p1', { botDelayMs: 99999 });
    expect(state.settings.botDelayMs).toBe(3000);

    expect(() => updateSettings(state, 'p2', { botDelayMs: 400 })).toThrow();
    expect(state.settings.botDelayMs).toBe(3000);
  });

  it('ignores a bot delay that is not a finite number', () => {
    const state = makeLobby();
    updateSettings(state, 'p1', { botDelayMs: 1200 });

    updateSettings(state, 'p1', { botDelayMs: Number.NaN });
    expect(state.settings.botDelayMs).toBe(1200);

    updateSettings(state, 'p1', { botDelayMs: 'fast' as unknown as number });
    expect(state.settings.botDelayMs).toBe(1200);

    updateSettings(state, 'p1', { botDelayMs: null as unknown as number });
    expect(state.settings.botDelayMs).toBe(1200);
  });
});

describe('Lobby: bot personalities', () => {
  it('lets the host give a bot another personality, which also renames it', () => {
    const state = makeLobby();
    setBotPersonality(state, 'p1', 'bot-a', 'keziah');

    const bot = state.players.find((p) => p.id === 'bot-a')!;
    expect(bot.botPersonality).toBe('keziah');
    expect(bot.name).toBe(BOT_PERSONALITIES.keziah.name);
    expect(bot.isBot).toBe(true);
    expect(describeBot(bot)).toContain(BOT_PERSONALITIES.keziah.tagline);
    // Seating is untouched
    expect(seatOrder(state)).toEqual(['p1', 'p2', 'bot-a', 'bot-b']);
  });

  it('accepts the personality the bot already has', () => {
    const state = makeLobby();
    setBotPersonality(state, 'p1', 'bot-a', 'abdul');
    expect(state.players.find((p) => p.id === 'bot-a')!.botPersonality).toBe('abdul');
  });

  it('refuses a personality another bot at the table already has', () => {
    const state = makeLobby();
    expect(() => setBotPersonality(state, 'p1', 'bot-a', 'lavinia')).toThrow();
    expect(state.players.find((p) => p.id === 'bot-a')!.botPersonality).toBe('abdul');
  });

  it('refuses anyone but the host, human seats, unknown personalities and a running game', () => {
    const state = makeLobby();
    expect(() => setBotPersonality(state, 'p2', 'bot-a', 'keziah')).toThrow();
    expect(() => setBotPersonality(state, 'p1', 'p2', 'keziah')).toThrow();
    expect(() => setBotPersonality(state, 'p1', 'nobody', 'keziah')).toThrow();
    expect(() =>
      setBotPersonality(state, 'p1', 'bot-a', 'nyarlathotep' as BotPersonalityId)
    ).toThrow();
    // Inherited object keys are not personalities
    expect(() =>
      setBotPersonality(state, 'p1', 'bot-a', 'constructor' as BotPersonalityId)
    ).toThrow();
    expect(state.players.find((p) => p.id === 'bot-a')!.botPersonality).toBe('abdul');

    startGame(state, 'p1');
    expect(() => setBotPersonality(state, 'p1', 'bot-a', 'keziah')).toThrow();
  });
});

describe('Lobby: seating order', () => {
  it('moves a player one seat up or down and renumbers the seats', () => {
    const state = makeLobby();

    movePlayerSeat(state, 'p1', 'bot-b', -1);
    expect(seatOrder(state)).toEqual(['p1', 'p2', 'bot-b', 'bot-a']);

    movePlayerSeat(state, 'p1', 'p1', 1);
    expect(seatOrder(state)).toEqual(['p2', 'p1', 'bot-b', 'bot-a']);

    expect(state.players.map((p) => p.seatIndex)).toEqual([0, 1, 2, 3]);
    expect(state.hostId).toBe('p1');
  });

  it('leaves the order alone at either end of the table', () => {
    const state = makeLobby();
    movePlayerSeat(state, 'p1', 'p1', -1);
    movePlayerSeat(state, 'p1', 'bot-b', 1);
    expect(seatOrder(state)).toEqual(['p1', 'p2', 'bot-a', 'bot-b']);
    expect(state.players.map((p) => p.seatIndex)).toEqual([0, 1, 2, 3]);
  });

  it('refuses anyone but the host, unknown players, odd directions and a running game', () => {
    const state = makeLobby();
    expect(() => movePlayerSeat(state, 'p2', 'p2', -1)).toThrow();
    expect(() => movePlayerSeat(state, 'p1', 'nobody', 1)).toThrow();
    expect(() => movePlayerSeat(state, 'p1', 'p2', 2 as unknown as 1)).toThrow();
    expect(() => movePlayerSeat(state, 'p1', 'p2', 0 as unknown as 1)).toThrow();
    expect(seatOrder(state)).toEqual(['p1', 'p2', 'bot-a', 'bot-b']);

    startGame(state, 'p1');
    expect(() => movePlayerSeat(state, 'p1', 'p2', 1)).toThrow();
  });

  it('deals the next game in the new order', () => {
    const state = makeLobby();
    movePlayerSeat(state, 'p1', 'bot-b', -1);
    movePlayerSeat(state, 'p1', 'bot-b', -1);
    startGame(state, 'p1', { initialDealerIndex: 0 });
    expect(seatOrder(state)).toEqual(['p1', 'bot-b', 'p2', 'bot-a']);
    expect(state.players.every((p) => p.hand.length === 1)).toBe(true);
  });
});

class TestWsClient {
  public ws: WebSocket;
  public messages: ServerMessage[] = [];
  private waiters: ((msg: ServerMessage) => boolean)[] = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data) => {
      const parsed = JSON.parse(String(data)) as ServerMessage;
      this.messages.push(parsed);
      this.waiters = this.waiters.filter((w) => !w(parsed));
    });
  }

  async waitOpen(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  /** Resolves with the first message of this type, old or new, that satisfies the predicate */
  waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (msg: Extract<ServerMessage, { type: T }>) => boolean
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const matches = (msg: ServerMessage): msg is Extract<ServerMessage, { type: T }> =>
      msg.type === type && (!predicate || predicate(msg as Extract<ServerMessage, { type: T }>));
    const existing = this.messages.find(matches);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve) => {
      this.waiters.push((msg) => {
        if (!matches(msg)) return false;
        resolve(msg);
        return true;
      });
    });
  }

  waitForView(predicate: (view: ClientGameView) => boolean): Promise<ClientGameView> {
    return this.waitFor('game_state', (m) => predicate(m.view)).then((m) => m.view);
  }

  close(): void {
    this.ws.close();
  }
}

describe('Lobby controls over the WebSocket server', () => {
  let instance: ServerInstance | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  it('applies bot speed, personality and seat changes from the host and refuses them from guests', async () => {
    instance = await startNecronomiconServer({ port: 0, host: '127.0.0.1', dataDir: null });
    const wsUrl = `ws://127.0.0.1:${instance.port}/ws`;
    const host = new TestWsClient(wsUrl);
    const guest = new TestWsClient(wsUrl);
    await Promise.all([host.waitOpen(), guest.waitOpen()]);

    host.send({ type: 'create_room', name: 'Henry' });
    const { roomCode, playerId: hostId } = await host.waitFor('session_established');
    guest.send({ type: 'join_room', roomCode, name: 'Anya' });
    const { playerId: guestId } = await guest.waitFor('session_established');

    host.send({ type: 'add_bot' });
    host.send({ type: 'add_bot' });
    const withBots = await guest.waitForView((v) => v.players.length === 4);
    const [botA, botB] = withBots.players.filter((p) => p.isBot);

    // Bot speed
    host.send({ type: 'update_settings', settings: { botDelayMs: 400 } });
    await guest.waitForView((v) => v.settings.botDelayMs === 400);

    // A personality nobody at the table has yet
    const free = (Object.keys(BOT_PERSONALITIES) as BotPersonalityId[]).find(
      (id) => id !== botA.botPersonality && id !== botB.botPersonality
    )!;
    host.send({ type: 'set_bot_personality', playerId: botA.id, personality: free });
    const renamed = await guest.waitForView(
      (v) => v.players.find((p) => p.id === botA.id)?.botPersonality === free
    );
    expect(renamed.players.find((p) => p.id === botA.id)!.name).toBe(
      BOT_PERSONALITIES[free].name
    );

    // Seating: the guest moves to the last seat
    host.send({ type: 'move_player', playerId: guestId, direction: 1 });
    host.send({ type: 'move_player', playerId: guestId, direction: 1 });
    const reseated = await guest.waitForView(
      (v) => v.players.length === 4 && v.players[3].id === guestId
    );
    expect(reseated.players.map((p) => p.id)).toEqual([hostId, botA.id, botB.id, guestId]);
    expect(reseated.players.map((p) => p.seatIndex)).toEqual([0, 1, 2, 3]);

    // Guests may not do any of it
    guest.messages = [];
    guest.send({ type: 'move_player', playerId: guestId, direction: -1 });
    await guest.waitFor('error');
    guest.messages = [];
    guest.send({ type: 'set_bot_personality', playerId: botB.id, personality: free });
    await guest.waitFor('error');
    guest.messages = [];
    guest.send({ type: 'update_settings', settings: { botDelayMs: 3000 } });
    await guest.waitFor('error');

    host.messages = [];
    host.send({ type: 'add_bot' });
    const final = await host.waitForView((v) => v.players.length === 5);
    expect(final.settings.botDelayMs).toBe(400);
    expect(final.players.slice(0, 4).map((p) => p.id)).toEqual([
      hostId,
      botA.id,
      botB.id,
      guestId,
    ]);

    host.close();
    guest.close();
  });
});
