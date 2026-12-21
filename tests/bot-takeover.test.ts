import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startNecronomiconServer, type ServerInstance } from '../src/server/index.js';
import { stepBotAction } from '../src/shared/bot.js';
import {
  addPlayerToLobby,
  advanceAfterTrickComplete,
  buildClientGameView,
  createInitialGameState,
  handSeatToBot,
  isBotDriven,
  markReadyForNextRound,
  reclaimSeat,
  returnToLobby,
  startGame,
  submitPrediction,
  updateSettings,
} from '../src/shared/engine.js';
import { ClientMessage, ServerMessage } from '../src/shared/protocol.js';
import { Card, ClientGameView, GameState, SPECIAL_CARD_IDS, Suit } from '../src/shared/types.js';

const num = (suit: Suit, rank: number): Card => ({
  id: `${suit}-${rank}`,
  kind: 'number',
  suit,
  rank,
});

/** Round 1 with p1 as dealer: p2 bids first, blue is trump */
function makeRunningGame(): GameState {
  const state = createInitialGameState('TEST', 'p1', 'Henry');
  addPlayerToLobby(state, 'p2', 'Anya');
  addPlayerToLobby(state, 'p3', 'Freya');
  startGame(state, 'p1', {
    initialDealerIndex: 0,
    deckOverride: [num('red', 5), num('red', 7), num('red', 9), num('blue', 3)],
  });
  expect(state.phase).toBe('predicting');
  expect(state.activePlayerId).toBe('p2');
  return state;
}

const seat = (state: GameState, id: string) => state.players.find((p) => p.id === id)!;

describe('Bot takeover of an offline seat (engine)', () => {
  it('waits for an offline human until the host hands the seat to a bot', () => {
    const state = makeRunningGame();
    const anya = seat(state, 'p2');
    anya.connected = false;

    expect(isBotDriven(anya)).toBe(false);
    expect(stepBotAction(state)).toBe(false);
    expect(anya.prediction).toBeNull();

    handSeatToBot(state, 'p1', 'p2');

    expect(anya.botControlled).toBe(true);
    expect(anya.isBot).toBe(false);
    expect(anya.name).toBe('Anya');
    expect(isBotDriven(anya)).toBe(true);
    expect(state.logs[state.logs.length - 1].message).toContain('Anya');

    expect(stepBotAction(state)).toBe(true);
    expect(anya.prediction).not.toBeNull();
    expect(state.activePlayerId).toBe('p3');
    // Freya is a connected human: nothing plays for her
    expect(stepBotAction(state)).toBe(false);
  });

  it('gives the seat back with its hand, bid and score when the human returns', () => {
    const state = makeRunningGame();
    const anya = seat(state, 'p2');
    anya.connected = false;
    handSeatToBot(state, 'p1', 'p2');
    stepBotAction(state);
    const bid = anya.prediction;
    const hand = anya.hand.map((c) => c.id);

    submitPrediction(state, 'p3', 0);
    // p1 may not make the bids add up to the single trick of round 1
    submitPrediction(state, 'p1', bid === 0 ? 0 : 1);
    expect(state.phase).toBe('playing');
    expect(state.activePlayerId).toBe('p2');

    anya.connected = true;
    expect(reclaimSeat(state, 'p2')).toBe(true);

    expect(anya.botControlled).toBe(false);
    expect(isBotDriven(anya)).toBe(false);
    expect(anya.hand.map((c) => c.id)).toEqual(hand);
    expect(anya.prediction).toBe(bid);
    expect(state.logs[state.logs.length - 1].message).toContain('Anya');
    // It is her turn, and the bot no longer plays it
    expect(stepBotAction(state)).toBe(false);
    expect(anya.hand).toHaveLength(1);

    // Nothing to reclaim on a seat that was never handed over
    expect(reclaimSeat(state, 'p3')).toBe(false);
    expect(reclaimSeat(state, 'p2')).toBe(false);
  });

  it('only hands over offline human seats during a game, and only when the host asks', () => {
    const state = makeRunningGame();

    // Connected player
    expect(() => handSeatToBot(state, 'p1', 'p2')).toThrow();

    seat(state, 'p2').connected = false;
    // Not the host
    expect(() => handSeatToBot(state, 'p3', 'p2')).toThrow();
    // Unknown seat
    expect(() => handSeatToBot(state, 'p1', 'nobody')).toThrow();
    expect(seat(state, 'p2').botControlled).toBeFalsy();

    const lobby = createInitialGameState('TEST', 'p1', 'Henry');
    addPlayerToLobby(lobby, 'p2', 'Anya');
    addPlayerToLobby(lobby, 'bot-1', 'Cultist Bot', true);
    seat(lobby, 'p2').connected = false;
    // No game running
    expect(() => handSeatToBot(lobby, 'p1', 'p2')).toThrow();
    startGame(lobby, 'p1');
    // Already a bot
    expect(() => handSeatToBot(lobby, 'p1', 'bot-1')).toThrow();
    handSeatToBot(lobby, 'p1', 'p2');
    expect(seat(lobby, 'p2').botControlled).toBe(true);
  });

  it('lets any connected player hand over the seat of an offline host', () => {
    const state = makeRunningGame();
    seat(state, 'p1').connected = false;
    seat(state, 'p2').connected = false;

    // An offline player cannot do it, and the host being away does not open up other seats
    expect(() => handSeatToBot(state, 'p2', 'p1')).toThrow();
    expect(() => handSeatToBot(state, 'p3', 'p2')).toThrow();

    handSeatToBot(state, 'p3', 'p1');
    expect(seat(state, 'p1').botControlled).toBe(true);
    expect(state.hostId).toBe('p1');
  });

  it('shows the takeover to every player without revealing the hand', () => {
    const state = makeRunningGame();
    seat(state, 'p2').connected = false;
    handSeatToBot(state, 'p1', 'p2');

    const view = buildClientGameView(state, 'p3');
    const anya = view.players.find((p) => p.id === 'p2')!;
    expect(anya.botControlled).toBe(true);
    expect(anya.isBot).toBe(false);
    expect(anya.connected).toBe(false);
    expect(view.players.find((p) => p.id === 'p1')!.botControlled).toBeFalsy();
    expect(JSON.stringify(view)).not.toContain(state.players[1].hand[0].id);
  });

  it('ends the takeover when the room returns to the lobby', () => {
    const state = makeRunningGame();
    seat(state, 'p2').connected = false;
    handSeatToBot(state, 'p1', 'p2');
    returnToLobby(state, 'p1');
    expect(seat(state, 'p2').botControlled).toBe(false);
  });

  it('keeps playing for an absent player in a rematch', () => {
    const state = makeRunningGame();
    seat(state, 'p2').connected = false;
    handSeatToBot(state, 'p1', 'p2');
    state.phase = 'game_over';

    // Too late to hand a seat over once the game has ended
    seat(state, 'p3').connected = false;
    expect(() => handSeatToBot(state, 'p1', 'p3')).toThrow();

    startGame(state, 'p1', {
      initialDealerIndex: 0,
      deckOverride: [num('red', 5), num('red', 7), num('red', 9), num('blue', 3)],
    });
    expect(seat(state, 'p2').botControlled).toBe(true);
    expect(seat(state, 'p3').botControlled).toBe(false);
    expect(state.activePlayerId).toBe('p2');
    expect(stepBotAction(state)).toBe(true);
  });

  it('plays whole games for handed-over seats, special cards included', () => {
    for (let game = 0; game < 5; game++) {
      const state = createInitialGameState('TEST', 'p1', 'Henry');
      addPlayerToLobby(state, 'p2', 'Anya');
      addPlayerToLobby(state, 'p3', 'Freya');
      addPlayerToLobby(state, 'p4', 'Olaf');
      updateSettings(state, 'p1', { specialCards: [...SPECIAL_CARD_IDS], customMaxRounds: 6 });
      startGame(state, 'p1');
      for (const p of state.players) {
        p.connected = false;
        p.botControlled = true;
      }

      let steps = 0;
      while (state.phase !== 'game_over') {
        if (++steps > 5000) throw new Error(`Game stalled in phase ${state.phase}`);
        if (state.phase === 'trick_complete') {
          advanceAfterTrickComplete(state);
        } else if (state.phase === 'round_summary') {
          markReadyForNextRound(state, 'p1', { forceByHost: true });
        } else {
          expect(stepBotAction(state)).toBe(true);
        }
      }

      expect(state.winnerIds.length).toBeGreaterThan(0);
      expect(state.players.every((p) => p.history.length === 6)).toBe(true);
      expect(state.players.every((p) => !p.isBot && p.botControlled)).toBe(true);
    }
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

  lastView(): ClientGameView {
    const states = this.messages.filter((m) => m.type === 'game_state');
    const last = states[states.length - 1];
    if (!last || last.type !== 'game_state') throw new Error('No game state received yet.');
    return last.view;
  }

  close(): void {
    this.ws.close();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Bot takeover over the WebSocket server', () => {
  let instance: ServerInstance | null = null;
  let tmpDir: string | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it('lets a bot play a dropped seat and returns it, hand included, on reconnect', async () => {
    instance = await startNecronomiconServer({ port: 0, host: '127.0.0.1', dataDir: null });
    const wsUrl = `ws://127.0.0.1:${instance.port}/ws`;
    const clients = [new TestWsClient(wsUrl), new TestWsClient(wsUrl), new TestWsClient(wsUrl)];
    await Promise.all(clients.map((c) => c.waitOpen()));

    clients[0].send({ type: 'create_room', name: 'Henry' });
    const hostSession = await clients[0].waitFor('session_established');
    const { roomCode } = hostSession;
    clients[1].send({ type: 'join_room', roomCode, name: 'Anya' });
    clients[2].send({ type: 'join_room', roomCode, name: 'Freya' });
    const sessions = [
      hostSession,
      await clients[1].waitFor('session_established'),
      await clients[2].waitFor('session_established'),
    ];
    await clients[0].waitForView((v) => v.players.length === 3);

    clients[0].send({ type: 'update_settings', settings: { botDelayMs: 200 } });
    clients[0].send({ type: 'start_game' });
    const started = await Promise.all(
      clients.map((c) => c.waitForView((v) => v.phase !== 'lobby' && v.activePlayerId !== null))
    );

    // Whoever has to act first drops out. If that is the host, another player hands the seat over.
    const victimId = started[0].activePlayerId!;
    const victimIndex = sessions.findIndex((s) => s.playerId === victimId);
    const victim = clients[victimIndex];
    const victimHand = started[victimIndex].yourHand.map((c) => c.id);
    const helperIndex = victimIndex === 0 ? 1 : 0;
    const helper = clients[helperIndex];
    const startPhase = started[0].phase;

    // A connected player's seat cannot be handed over
    helper.messages = [];
    helper.send({ type: 'hand_seat_to_bot', playerId: victimId });
    await helper.waitFor('error');

    victim.close();
    await helper.waitForView(
      (v) => v.players.find((p) => p.id === victimId)?.connected === false
    );

    // Nobody plays for the dropped player until asked to
    await sleep(600);
    expect(helper.lastView().activePlayerId).toBe(victimId);
    expect(helper.lastView().phase).toBe(startPhase);
    expect(helper.lastView().players.find((p) => p.id === victimId)!.botControlled).toBeFalsy();

    helper.send({ type: 'hand_seat_to_bot', playerId: victimId });
    const takenOver = await helper.waitForView(
      (v) => v.players.find((p) => p.id === victimId)?.botControlled === true
    );
    expect(takenOver.players.find((p) => p.id === victimId)!.isBot).toBe(false);

    // The bot takes the turn the table was waiting for
    await helper.waitForView((v) => v.activePlayerId !== victimId || v.phase !== startPhase);

    const back = new TestWsClient(wsUrl);
    await back.waitOpen();
    back.send({
      type: 'reconnect_room',
      roomCode,
      sessionToken: sessions[victimIndex].sessionToken,
    });
    const restored = await back.waitForView((v) => v.youId === victimId);
    const me = restored.players.find((p) => p.id === victimId)!;
    expect(me.connected).toBe(true);
    expect(me.botControlled).toBeFalsy();
    expect(me.name).toBe(started[0].players.find((p) => p.id === victimId)!.name);
    // Still the cards that were dealt to this seat, minus any the bot has played
    expect(restored.yourHand.length).toBe(me.handCount);
    for (const card of restored.yourHand) {
      expect(victimHand).toContain(card.id);
    }
    await helper.waitForView(
      (v) => v.players.find((p) => p.id === victimId)?.botControlled !== true &&
        v.players.find((p) => p.id === victimId)?.connected === true
    );

    back.close();
    clients.forEach((c) => c.close());
  }, 20000);

  it('restores rooms saved before bot takeover existed and keeps a saved takeover running', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'necronomicon-rooms-'));

    // A game saved by an older server: none of the fields added since
    const oldState = makeRunningGame();
    oldState.roomCode = 'OLD1';
    const oldSave = JSON.parse(JSON.stringify(oldState)) as Record<string, unknown> & {
      players: Record<string, unknown>[];
    };
    delete oldSave.roundTricks;
    delete oldSave.deepOneSwap;
    for (const p of oldSave.players) {
      delete p.botControlled;
      delete p.dynamitedWins;
      delete p.botPersonality;
    }

    // A game saved while a bot was playing the seat whose turn it is
    const takenOver = makeRunningGame();
    takenOver.roomCode = 'BOT1';
    takenOver.settings.botDelayMs = 200;
    seat(takenOver, 'p2').connected = false;
    handSeatToBot(takenOver, 'p1', 'p2');

    const tokens = { p1: 'token-1', p2: 'token-2', p3: 'token-3' };
    fs.writeFileSync(
      path.join(tmpDir, 'rooms.json'),
      JSON.stringify([
        { state: oldSave, tokens, updatedAt: Date.now() },
        { state: takenOver, tokens, updatedAt: Date.now() },
      ]),
      'utf8'
    );

    instance = await startNecronomiconServer({ port: 0, host: '127.0.0.1', dataDir: tmpDir });
    const wsUrl = `ws://127.0.0.1:${instance.port}/ws`;

    const oldPlayer = new TestWsClient(wsUrl);
    await oldPlayer.waitOpen();
    oldPlayer.send({ type: 'reconnect_room', roomCode: 'OLD1', sessionToken: 'token-2' });
    const oldView = await oldPlayer.waitForView((v) => v.youId === 'p2');
    expect(oldView.phase).toBe('predicting');
    expect(oldView.activePlayerId).toBe('p2');
    expect(oldView.yourHand.map((c) => c.id)).toEqual(['red-5']);
    expect(oldView.players.every((p) => !p.botControlled)).toBe(true);
    // The restored game is playable
    oldPlayer.send({ type: 'submit_prediction', prediction: 1 });
    await oldPlayer.waitForView((v) => v.players.find((p) => p.id === 'p2')?.prediction === 1);

    const watcher = new TestWsClient(wsUrl);
    await watcher.waitOpen();
    watcher.send({ type: 'reconnect_room', roomCode: 'BOT1', sessionToken: 'token-3' });
    const botView = await watcher.waitForView(
      (v) => v.youId === 'p3' && v.players.find((p) => p.id === 'p2')?.prediction !== null
    );
    expect(botView.players.find((p) => p.id === 'p2')!.botControlled).toBe(true);
    expect(botView.activePlayerId).toBe('p3');

    oldPlayer.close();
    watcher.close();
  }, 20000);
});
