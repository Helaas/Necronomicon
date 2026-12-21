import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildScoreSeries, computeAwards, computePlayerStats } from '../src/client/gameStats.js';
import { soundsForTransition } from '../src/client/soundEvents.js';
import {
  Card,
  ClientGameView,
  PlayedTrickCard,
  PlayerRoundHistory,
  PublicPlayerView,
  TrickState,
} from '../src/shared/types.js';

function player(id: string, name: string, history: PlayerRoundHistory[] = []): PublicPlayerView {
  return {
    id,
    name,
    isBot: false,
    connected: true,
    seatIndex: 0,
    score: history[history.length - 1]?.cumulativeScore ?? 0,
    handCount: 0,
    prediction: null,
    initialPrediction: null,
    tricksWon: 0,
    dynamitedWins: 0,
    readyForNextRound: false,
    hasSelectedPassCard: false,
    history,
  };
}

/** Rounds given as [bid, tricks won, delta, tricks lost to Dynamite?] */
function rounds(...entries: [number, number, number, number?][]): PlayerRoundHistory[] {
  let score = 0;
  return entries.map(([bid, won, delta, dynamited], idx) => {
    score += delta;
    return {
      round: idx + 1,
      initialPrediction: bid,
      finalPrediction: bid,
      tricksWon: won,
      ...(dynamited === undefined ? {} : { dynamitedWins: dynamited }),
      delta,
      cumulativeScore: score,
      hit: bid === won,
    };
  });
}

describe('Score chart series and ritual awards', () => {
  const henry = player('p1', 'Henry', rounds([1, 1, 30], [0, 1, -10, 1], [2, 2, 40]));
  const anya = player('p2', 'Anya', rounds([0, 0, 20], [1, 1, 30], [1, 3, -20, 2]));
  const freya = player('p3', 'Freya', rounds([0, 1, -10], [2, 0, -20], [0, 0, 20]));
  const table = [henry, anya, freya];

  it('starts every line at zero and follows the cumulative score', () => {
    const series = buildScoreSeries(table);
    expect(series.map((s) => s.playerId)).toEqual(['p1', 'p2', 'p3']);
    expect(series[0].name).toBe('Henry');
    expect(series[0].points).toEqual([
      { round: 0, score: 0 },
      { round: 1, score: 30 },
      { round: 2, score: 20 },
      { round: 3, score: 60 },
    ]);
    expect(series[2].points.map((p) => p.score)).toEqual([0, -10, -30, -10]);

    expect(buildScoreSeries([player('p1', 'Henry')])[0].points).toEqual([{ round: 0, score: 0 }]);
  });

  it('counts hit rate, tricks lost to Dynamite and the biggest swing per player', () => {
    const [h, a, f] = computePlayerStats(table);
    expect(h).toMatchObject({ playerId: 'p1', rounds: 3, hits: 2, dynamitedTricks: 1 });
    expect(h.hitRate).toBeCloseTo(2 / 3);
    expect(h.biggestSwing).toEqual({ round: 3, delta: 40 });

    expect(a).toMatchObject({ hits: 2, dynamitedTricks: 2 });
    // +30 in round 2 beats -20 in round 3
    expect(a.biggestSwing).toEqual({ round: 2, delta: 30 });

    expect(f).toMatchObject({ hits: 1, dynamitedTricks: 0 });
    expect(f.hitRate).toBeCloseTo(1 / 3);
    // -20 in round 2 and +20 in round 3 are equally big: the earlier round wins
    expect(f.biggestSwing).toEqual({ round: 2, delta: -20 });
  });

  it('copes with players who have not finished a round and with old saves', () => {
    const [fresh] = computePlayerStats([player('p1', 'Henry')]);
    expect(fresh).toMatchObject({ rounds: 0, hits: 0, hitRate: 0, dynamitedTricks: 0 });
    expect(fresh.biggestSwing).toBeNull();
    expect(computeAwards([player('p1', 'Henry'), player('p2', 'Anya')])).toEqual([]);
  });

  it('hands out the awards and shares them on a tie', () => {
    const awards = computeAwards(table);
    const byId = Object.fromEntries(awards.map((a) => [a.id, a]));

    expect(byId.oracle.playerIds.sort()).toEqual(['p1', 'p2']);
    expect(byId.oracle.detail).toContain('67%');
    expect(byId.dynamite.playerIds).toEqual(['p2']);
    expect(byId.swing.playerIds).toEqual(['p1']);
    expect(byId.swing.detail).toContain('40');
    expect(byId.swing.detail).toContain('3');
    for (const award of awards) {
      expect(award.title.length).toBeGreaterThan(0);
    }
  });

  it('leaves out the Dynamite award when no trick was blown up', () => {
    const calm = [
      player('p1', 'Henry', rounds([1, 1, 30])),
      player('p2', 'Anya', rounds([0, 1, -10])),
    ];
    const ids = computeAwards(calm).map((a) => a.id);
    expect(ids).toContain('oracle');
    expect(ids).toContain('swing');
    expect(ids).not.toContain('dynamite');
  });

  it('names a negative swing as a loss', () => {
    const awards = computeAwards([
      player('p1', 'Henry', rounds([0, 0, 20], [3, 0, -30])),
      player('p2', 'Anya', rounds([0, 0, 20], [0, 0, 20])),
    ]);
    const swing = awards.find((a) => a.id === 'swing')!;
    expect(swing.playerIds).toEqual(['p1']);
    expect(swing.detail).toMatch(/[-−]30/);
  });
});

const numberCard = (rank: number): Card => ({ id: `red-${rank}`, kind: 'number', suit: 'red', rank });

function played(playerId: string, card: Card, kind?: PlayedTrickCard['effective']['kind']): PlayedTrickCard {
  return {
    playerId,
    card,
    effective: { kind: kind ?? (card.kind as PlayedTrickCard['effective']['kind']), suit: card.suit, value: card.rank },
  };
}

function trick(trickNumber: number, cards: PlayedTrickCard[], dynamited = false): TrickState {
  return {
    trickNumber,
    leaderId: 'p1',
    leadSuit: 'red',
    suitLockedFree: false,
    cards,
    wouldBeWinnerId: null,
    winnerId: null,
    dynamited,
  };
}

function view(overrides: Partial<ClientGameView> = {}): ClientGameView {
  return {
    roomCode: 'TEST',
    hostId: 'p1',
    youId: 'p1',
    yourHand: [],
    yourSelectedPassCardId: null,
    phase: 'playing',
    settings: {
      specialCards: [],
      enforcePredictionRestriction: true,
      customMaxRounds: null,
      botDelayMs: 850,
    },
    players: [player('p1', 'Henry'), player('p2', 'Anya'), player('p3', 'Freya')],
    round: 3,
    maxRounds: 20,
    dealerIndex: 0,
    activePlayerId: 'p2',
    trumpCardOnDeck: null,
    doppelgangerTarget: null,
    deepOneSwap: null,
    trumpSuit: 'blue',
    remainingDeckCount: 0,
    currentTrick: trick(1, []),
    lastCompletedTrick: null,
    tricksPlayedInRound: 0,
    dynamitedTricksInRound: 0,
    activePendingEffect: null,
    logs: [],
    winnerIds: [],
    ...overrides,
  };
}

describe('Which sounds a game update plays', () => {
  it('stays silent on the first view, in the lobby and when switching rooms', () => {
    const mine = view({ activePlayerId: 'p1', currentTrick: trick(1, [played('p2', numberCard(4))]) });
    expect(soundsForTransition(null, mine)).toEqual([]);
    expect(soundsForTransition(view({ roomCode: 'OTHER' }), mine)).toEqual([]);
    expect(soundsForTransition(view(), view({ phase: 'lobby', activePlayerId: null }))).toEqual([]);
  });

  it('stays silent when nothing audible changed', () => {
    const same = view({ currentTrick: trick(1, [played('p2', numberCard(4))]) });
    expect(soundsForTransition(same, { ...same, logs: [] })).toEqual([]);
  });

  it('ticks for a played card, once even when several arrive together', () => {
    const before = view({ currentTrick: trick(1, []) });
    const one = view({ activePlayerId: 'p3', currentTrick: trick(1, [played('p2', numberCard(4))]) });
    const three = view({
      activePlayerId: 'p3',
      currentTrick: trick(1, [
        played('p2', numberCard(4)),
        played('p3', numberCard(5)),
        played('p2', numberCard(6)),
      ]),
    });
    expect(soundsForTransition(before, one)).toEqual(['cardPlay']);
    expect(soundsForTransition(before, three)).toEqual(['cardPlay']);
    expect(soundsForTransition(one, three)).toEqual(['cardPlay']);
  });

  it('hears the first card of a new trick', () => {
    const before = view({ currentTrick: trick(1, [played('p2', numberCard(4)), played('p3', numberCard(5))]) });
    const after = view({ activePlayerId: 'p3', currentTrick: trick(2, [played('p2', numberCard(9))]) });
    expect(soundsForTransition(before, after)).toContain('cardPlay');
  });

  it('gives special cards and Cthulhu their own sting', () => {
    const before = view({ currentTrick: trick(1, []) });
    const special = view({
      activePlayerId: 'p3',
      currentTrick: trick(1, [played('p2', { id: 'dreamer', kind: 'dreamer' })]),
    });
    const cthulhu = view({
      activePlayerId: 'p3',
      currentTrick: trick(1, [played('p2', { id: 'cthulhu', kind: 'cthulhu' })]),
    });
    const copied = view({
      activePlayerId: 'p3',
      currentTrick: trick(1, [played('p2', { id: 'doppelganger', kind: 'doppelganger' }, 'cthulhu')]),
    });
    expect(soundsForTransition(before, special)).toEqual(['special']);
    expect(soundsForTransition(before, cthulhu)).toEqual(['cthulhu']);
    expect(soundsForTransition(before, copied)).toEqual(['cthulhu']);
  });

  it('booms when a trick ends blown up, after the card sound', () => {
    const before = view({ currentTrick: trick(1, [played('p2', numberCard(4)), played('p3', numberCard(5))]) });
    const after = view({
      phase: 'trick_complete',
      activePlayerId: null,
      currentTrick: trick(
        1,
        [
          played('p2', numberCard(4)),
          played('p3', numberCard(5)),
          played('p1', { id: 'dynamite', kind: 'dynamite' }),
        ],
        true
      ),
    });
    const sounds = soundsForTransition(before, after);
    expect(sounds[sounds.length - 1]).toBe('dynamite');
    expect(sounds).not.toContain('yourTurn');
    // Still on the table a moment later: no second boom
    expect(soundsForTransition(after, { ...after, logs: [] })).toEqual([]);
  });

  it('sweeps the trick away, and plays the fanfare instead at the end of a round or game', () => {
    const done = view({
      phase: 'trick_complete',
      activePlayerId: null,
      currentTrick: trick(1, [played('p2', numberCard(4))]),
    });
    expect(soundsForTransition(done, view({ activePlayerId: 'p3', currentTrick: trick(2, []) }))).toEqual([
      'trickSweep',
    ]);
    expect(
      soundsForTransition(done, view({ phase: 'round_summary', activePlayerId: null, currentTrick: null }))
    ).toEqual(['roundEnd']);
    expect(
      soundsForTransition(done, view({ phase: 'game_over', activePlayerId: null, currentTrick: null }))
    ).toEqual(['gameOver']);
  });

  it('chimes last when it becomes your move, and only once', () => {
    const before = view({ activePlayerId: 'p3', currentTrick: trick(1, [played('p2', numberCard(4))]) });
    const mine = view({
      activePlayerId: 'p1',
      currentTrick: trick(1, [played('p2', numberCard(4)), played('p3', numberCard(5))]),
    });
    expect(soundsForTransition(before, mine)).toEqual(['cardPlay', 'yourTurn']);
    expect(soundsForTransition(mine, { ...mine, logs: [] })).toEqual([]);

    const bidding = view({ phase: 'predicting', activePlayerId: 'p1', currentTrick: null });
    expect(
      soundsForTransition(view({ phase: 'predicting', activePlayerId: 'p3', currentTrick: null }), bidding)
    ).toEqual(['yourTurn']);

    // Someone else's turn, or watching without a seat
    expect(soundsForTransition(mine, before)).not.toContain('yourTurn');
    expect(soundsForTransition({ ...before, youId: null }, { ...mine, youId: null })).not.toContain(
      'yourTurn'
    );
  });

  it('chimes when the Puppeteer waits for your card', () => {
    const before = view({ activePlayerId: 'p3' });
    const waiting = view({
      phase: 'resolving_puppeteer',
      activePlayerId: null,
      activePendingEffect: { type: 'puppeteer', waitingOnPlayerIds: ['p1', 'p2'] },
    });
    const passed = view({
      phase: 'resolving_puppeteer',
      activePlayerId: null,
      activePendingEffect: { type: 'puppeteer', waitingOnPlayerIds: ['p2'] },
    });
    expect(soundsForTransition(before, waiting)).toEqual(['yourTurn']);
    expect(soundsForTransition(waiting, passed)).toEqual([]);
  });
});

describe('Sound setting', () => {
  /** A browser with storage and a countable AudioContext, for a freshly loaded sound module */
  async function loadSound(stored: Record<string, string> = {}) {
    const storage = new Map(Object.entries(stored));
    const created: string[] = [];
    const node = () => {
      const param = { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
      return { gain: param, frequency: param, Q: param, connect() {}, start() {}, stop() {}, type: '', buffer: null };
    };
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      sampleRate = 44100;
      destination = {};
      constructor() {
        created.push('context');
      }
      createGain = node;
      createOscillator = () => {
        created.push('oscillator');
        return node();
      };
      createBiquadFilter = node;
      createBufferSource = node;
      createBuffer = () => ({ getChannelData: () => new Float32Array(1) });
      resume = () => Promise.resolve();
    }
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
      },
      AudioContext: FakeAudioContext,
      addEventListener() {},
      removeEventListener() {},
    });
    vi.resetModules();
    const sound = await import('../src/client/sound.js');
    return { sound, storage, created };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is off until the player turns it on, and makes no sound or audio context before that', async () => {
    const { sound, storage, created } = await loadSound();
    expect(sound.isSoundEnabled()).toBe(false);

    sound.playSound('yourTurn');
    sound.playSound('cardPlay');
    sound.playSound('toggleOn');
    expect(created).toEqual([]);
    expect(storage.size).toBe(0);
  });

  it('plays once enabled and remembers the choice', async () => {
    const { sound, storage, created } = await loadSound();
    sound.setSoundEnabled(true);
    expect(sound.isSoundEnabled()).toBe(true);
    expect(storage.get('necronomicon_sound_v1')).toBe('on');
    expect(created.filter((c) => c === 'context')).toHaveLength(1);

    const before = created.length;
    sound.playSound('yourTurn');
    expect(created.length).toBeGreaterThan(before);
    expect(created.filter((c) => c === 'context')).toHaveLength(1);

    sound.setSoundEnabled(false);
    expect(storage.get('necronomicon_sound_v1')).toBe('off');
    const afterOff = created.length;
    sound.playSound('yourTurn');
    expect(created.length).toBe(afterOff);
  });

  it('reads the stored choice on the next visit and treats anything else as off', async () => {
    expect((await loadSound({ necronomicon_sound_v1: 'on' })).sound.isSoundEnabled()).toBe(true);
    expect((await loadSound({ necronomicon_sound_v1: 'off' })).sound.isSoundEnabled()).toBe(false);
    expect((await loadSound({ necronomicon_sound_v1: 'true' })).sound.isSoundEnabled()).toBe(false);
  });

  it('survives a browser without storage or audio', async () => {
    vi.stubGlobal('window', {
      get localStorage(): never {
        throw new Error('blocked');
      },
      addEventListener() {},
      removeEventListener() {},
    });
    vi.resetModules();
    const sound = await import('../src/client/sound.js');
    expect(sound.isSoundEnabled()).toBe(false);
    expect(() => sound.setSoundEnabled(true)).not.toThrow();
    expect(() => sound.playSound('dynamite')).not.toThrow();
  });
});
