import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startNecronomiconServer, type ServerInstance } from '../src/server/index.js';
import { ClientMessage, ServerMessage } from '../src/shared/protocol.js';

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

  waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (msg: Extract<ServerMessage, { type: T }>) => boolean
  ): Promise<Extract<ServerMessage, { type: T }>> {
    for (const existing of this.messages) {
      if (existing.type === type) {
        const typed = existing as Extract<ServerMessage, { type: T }>;
        if (!predicate || predicate(typed)) {
          return Promise.resolve(typed);
        }
      }
    }

    return new Promise((resolve) => {
      this.waiters.push((msg) => {
        if (msg.type === type) {
          const typed = msg as Extract<ServerMessage, { type: T }>;
          if (!predicate || predicate(typed)) {
            resolve(typed);
            return true;
          }
        }
        return false;
      });
    });
  }

  close(): void {
    this.ws.close();
  }
}

describe('Multiplayer WebSocket Server & Reconnection', () => {
  let instance: ServerInstance | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  it('creates rooms, joins multiple players, hides opponent hands, and restores seats on mobile reconnect', async () => {
    instance = await startNecronomiconServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: null,
    });

    const wsUrl = `ws://127.0.0.1:${instance.port}/ws`;
    const hostClient = new TestWsClient(wsUrl);
    const friend1 = new TestWsClient(wsUrl);
    const friend2 = new TestWsClient(wsUrl);

    await Promise.all([
      hostClient.waitOpen(),
      friend1.waitOpen(),
      friend2.waitOpen(),
    ]);

    hostClient.send({ type: 'create_room', name: 'Henry' });
    const hostSession = await hostClient.waitFor('session_established');
    const roomCode = hostSession.roomCode;

    // Verify public HTTP room check endpoint
    const res = await fetch(`http://127.0.0.1:${instance.port}/api/room/${roomCode}`);
    const roomInfo = (await res.json()) as { exists: boolean; playerCount: number };
    expect(roomInfo.exists).toBe(true);
    expect(roomInfo.playerCount).toBe(1);

    friend1.send({ type: 'join_room', roomCode, name: 'Anya' });
    const friend1Session = await friend1.waitFor('session_established');

    friend2.send({ type: 'join_room', roomCode, name: 'Freya' });
    await friend2.waitFor('session_established');

    await hostClient.waitFor(
      'game_state',
      (m) => m.view.players.length === 3
    );

    hostClient.messages = [];
    friend1.messages = [];
    hostClient.send({ type: 'start_game' });

    const hostGameView = await hostClient.waitFor(
      'game_state',
      (m) => m.view.phase !== 'lobby'
    );
    const friend1GameView = await friend1.waitFor(
      'game_state',
      (m) => m.view.phase !== 'lobby'
    );

    expect(hostGameView.view.yourHand.length).toBe(1);
    expect(friend1GameView.view.yourHand.length).toBe(1);
    // Ensure hands are distinct private cards
    expect(hostGameView.view.yourHand[0].id).not.toBe(
      friend1GameView.view.yourHand[0].id
    );

    // Simulate Anya's phone locking / disconnecting and reconnecting with sessionToken
    const originalAnyaCardId = friend1GameView.view.yourHand[0].id;
    friend1.close();

    const friend1Reconnected = new TestWsClient(wsUrl);
    await friend1Reconnected.waitOpen();
    friend1Reconnected.send({
      type: 'reconnect_room',
      roomCode,
      sessionToken: friend1Session.sessionToken,
    });

    const restoredView = await friend1Reconnected.waitFor('game_state');
    expect(restoredView.view.youId).toBe(friend1Session.playerId);
    expect(restoredView.view.yourHand[0].id).toBe(originalAnyaCardId);

    hostClient.close();
    friend2.close();
    friend1Reconnected.close();
  });
});
