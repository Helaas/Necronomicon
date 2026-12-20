import { describe, expect, it } from 'vitest';
import { stepBotAction } from '../src/shared/bot.js';
import { buildBotObservation } from '../src/shared/botKnowledge.js';
import {
  BOT_PERSONALITIES,
  chooseBid,
  choosePlay,
  findScoreLeader,
  getBotPersonality,
  pickBotReactions,
  pickNextBotPersonality,
  SPITE_WINDOW,
  STYLE_WINDOW,
  takeReactionSnapshot,
} from '../src/shared/botPersonalities.js';
import { BotEvaluator, pickBest } from '../src/shared/botStrategy.js';
import { shuffleCards } from '../src/shared/cards.js';
import {
  addPlayerToLobby,
  advanceAfterTrickComplete,
  beginRound,
  buildClientGameView,
  createInitialGameState,
  markReadyForNextRound,
  playCard,
  startGame,
  updateSettings,
} from '../src/shared/engine.js';
import {
  BOT_PERSONALITY_IDS,
  BotPersonalityId,
  Card,
  GameState,
  SPECIAL_CARD_IDS,
  SpecialCardId,
  Suit,
} from '../src/shared/types.js';
import { createBotTable, createRng, isReachableBid, runSelfPlay } from './support/botSim.js';

function card(spec: string): Card {
  const [kind, rank] = spec.split('-');
  return ['red', 'blue', 'green', 'yellow'].includes(kind)
    ? { id: spec, kind: 'number', suit: kind as Suit, rank: Number(rank) }
    : { id: spec, kind: kind as Card['kind'] };
}

/**
 * Deals fixed hands to a table where p0 leads and the last player deals.
 * The first player is human, the others are bots.
 */
function deal(
  hands: string[][],
  trump: string,
  specials: SpecialCardId[] = [],
  personality: BotPersonalityId = 'randolph'
): GameState {
  const state = createInitialGameState('TEST', 'p0', 'Human');
  for (let i = 1; i < hands.length; i++) {
    addPlayerToLobby(state, `p${i}`, `Bot ${i}`, true, personality);
  }
  updateSettings(state, 'p0', { specialCards: specials });
  startGame(state, 'p0', { rng: createRng(1) });
  const round = hands[0].length;
  const deck: Card[] = [];
  for (let c = 0; c < round; c++) {
    for (const hand of hands) deck.push(card(hand[c]));
  }
  beginRound(state, round, hands.length - 1, { deckOverride: [...deck, card(trump)] });
  return state;
}

/** Skips the bidding: every player gets the given bid and tricks already won */
function setBids(state: GameState, bids: number[], won: number[] = []): void {
  state.players.forEach((p, i) => {
    p.prediction = bids[i];
    p.initialPrediction = bids[i];
    p.tricksWon = won[i] ?? 0;
  });
  state.phase = 'playing';
  state.activePlayerId = 'p0';
  state.currentTrick = {
    trickNumber: 1,
    leaderId: 'p0',
    leadSuit: null,
    suitLockedFree: false,
    cards: [],
    wouldBeWinnerId: null,
    winnerId: null,
    dynamited: false,
  };
}

/** Plays whole all-bot games and calls back before every bot decision */
function playBotGames(
  options: { games: number; players: number; specials?: readonly SpecialCardId[]; seed: number },
  beforeDecision: (state: GameState, rng: () => number) => void
): void {
  runSelfPlay({
    ...options,
    step: (state, rng) => {
      beforeDecision(state, rng);
      return stepBotAction(state, rng);
    },
  });
}

describe('Unreliable Narrator decisions', () => {
  it("raises the bid when a lowered one could no longer be met (Kristof's case)", () => {
    const state = deal(
      [
        ['red-2', 'red-3'],
        ['unreliable_narrator', 'lunatic-1'],
        ['blue-2', 'blue-3'],
      ],
      'yellow-5',
      ['unreliable_narrator']
    );
    setBids(state, [0, 1, 0]);
    playCard(state, 'p0', 'red-2');
    playCard(state, 'p1', 'unreliable_narrator', { chosenSuit: 'yellow' });
    playCard(state, 'p2', 'blue-2');

    // Bid 1, won 1, only a Lunatic left: bid 0 is a sure miss
    expect(state.phase).toBe('resolving_narrator');
    expect(state.activePlayerId).toBe('p1');
    stepBotAction(state);
    expect(state.players[1].prediction).toBe(2);
  });

  it('never picks an unreachable bid while the other one is reachable', () => {
    let choices = 0;
    for (const players of [3, 5, 8]) {
      playBotGames({ games: 12, players, specials: SPECIAL_CARD_IDS, seed: 11 }, (state) => {
        if (state.phase !== 'resolving_narrator') return;
        if (state.pendingEffects[1]?.type === 'narrator') return;
        const bot = state.players.find((p) => p.id === state.activePlayerId)!;
        const bid = bot.prediction ?? 0;
        const reachable = ([1, -1] as const).filter((delta) =>
          isReachableBid(bid + delta, bot.tricksWon, bot.hand.length, state.round)
        );
        const offered = new BotEvaluator(buildBotObservation(state, bot.id))
          .scoreNarratorDeltas()
          .map((d) => d.delta);
        if (reachable.length > 0) expect(reachable).toEqual(expect.arrayContaining(offered));
        choices += 1;
      });
    }
    expect(choices).toBeGreaterThan(50);
  });

  it('does not count on the Narrator for the single trick it needs', () => {
    const hands = [
      ['red-2', 'red-3', 'blue-4'],
      ['green-5', 'unreliable_narrator', 'lunatic-1'],
      ['blue-2', 'blue-3', 'red-4'],
    ];
    const bidding = deal(hands, 'yellow-5', ['unreliable_narrator']);
    const bids = new BotEvaluator(buildBotObservation(bidding, 'p1')).scoreBids(true);
    expect(pickBest(bids).bid).toBe(0);
  });

  it.each([
    { need: 0, hand: ['unreliable_narrator', 'lunatic-1'], plays: 'unreliable_narrator' },
    { need: 1, hand: ['unreliable_narrator', 'lunatic-1', 'green-5'], plays: 'green-5' },
    { need: 2, hand: ['unreliable_narrator', 'lunatic-1'], plays: 'unreliable_narrator' },
  ])('takes the trick with $plays when it needs $need more', ({ need, hand, plays }) => {
    // A Narrator win is worth 0 or 2 tricks, so it fits need 0 and 2 but never need 1
    const state = deal(
      [
        ['green-3', 'red-3', 'blue-4'].slice(0, hand.length),
        ['green-4', 'blue-3', 'red-4'].slice(0, hand.length),
        hand,
      ],
      'yellow-5',
      ['unreliable_narrator']
    );
    setBids(state, [0, 0, need]);
    playCard(state, 'p0', 'green-3');
    playCard(state, 'p1', 'green-4');
    const best = pickBest(new BotEvaluator(buildBotObservation(state, 'p2')).scorePlays());
    expect(best.card.id).toBe(plays);
    expect(best.winChance).toBe(1);
  });
});

describe('Bot knowledge', () => {
  it('decides the same whatever the hidden hands and the deck contain', () => {
    const rng = createRng(99);
    let compared = 0;
    playBotGames({ games: 4, players: 4, specials: SPECIAL_CARD_IDS, seed: 21 }, (state) => {
      const botId =
        state.phase === 'resolving_puppeteer'
          ? state.players.find(
              (p) =>
                state.pendingEffects[0].type === 'puppeteer' &&
                !state.pendingEffects[0].selections[p.id]
            )!.id
          : state.activePlayerId!;
      const observation = buildBotObservation(state, botId);

      // Deal the unseen cards again: same hand sizes, different cards
      const reshuffled = structuredClone(state);
      const pool = shuffleCards(observation.unseen, rng);
      for (const p of reshuffled.players) {
        if (p.id !== botId) p.hand = pool.splice(0, p.hand.length);
      }
      expect(buildBotObservation(reshuffled, botId)).toEqual(observation);

      if (state.phase === 'resolving_puppeteer') return;
      const original = structuredClone(state);
      stepBotAction(original, createRng(5));
      stepBotAction(reshuffled, createRng(5));
      const after = (s: GameState) => ({
        bid: s.players.find((p) => p.id === botId)!.prediction,
        hand: s.players.find((p) => p.id === botId)!.hand.map((c) => c.id),
        trump: s.trumpSuit,
      });
      if (original.phase !== 'resolving_puppeteer') {
        expect(after(reshuffled)).toEqual(after(original));
        compared += 1;
      }
    });
    expect(compared).toBeGreaterThan(200);
  });

  it('treats a trump Queen as a sure winner once everything above it is gone', () => {
    const state = deal(
      [
        ['red-2', 'red-3'],
        ['blue-2', 'blue-3'],
        ['yellow-12', 'blue-4'],
      ],
      'yellow-5'
    );
    setBids(state, [1, 1, 1]);
    playCard(state, 'p0', 'red-2');
    playCard(state, 'p1', 'blue-2');
    const queenNow = () => {
      // As if the bot were leading with it
      const observation = buildBotObservation(state, 'p2');
      observation.trick = { ...observation.trick!, cards: [], leadSuit: null };
      const plays = new BotEvaluator(observation).scorePlays();
      return plays.find((p) => p.card.id === 'yellow-12')!.winChance;
    };
    const before = queenNow();
    expect(before).toBeLessThan(0.98);

    const gone = ['yellow-13', 'necromancer-1', 'necromancer-2', 'necromancer-3', 'necromancer-4'];
    state.roundTricks.push({
      ...state.currentTrick!,
      trickNumber: 99,
      cards: gone.map((id) => ({
        playerId: 'p0',
        card: card(id),
        effective: id.startsWith('necro')
          ? { kind: 'necromancer' }
          : { kind: 'number', suit: 'yellow', value: 13 },
      })),
    });
    expect(queenNow()).toBe(1);
  });

  it('remembers who ran out of a suit until they receive a new card', () => {
    const state = deal(
      [
        ['red-2', 'puppeteer', 'red-9'],
        ['blue-2', 'blue-3', 'blue-4'],
        ['red-5', 'green-4', 'green-5'],
      ],
      'yellow-5',
      ['puppeteer']
    );
    setBids(state, [1, 1, 0]);
    playCard(state, 'p0', 'red-2');
    playCard(state, 'p1', 'blue-2');
    playCard(state, 'p2', 'red-5');
    const voidsOfP1 = () =>
      [...buildBotObservation(state, 'p2').opponents.find((o) => o.id === 'p1')!.voidSuits];
    expect(voidsOfP1()).toEqual(['red']);

    advanceAfterTrickComplete(state);
    state.activePlayerId = 'p0';
    playCard(state, 'p0', 'puppeteer', { chosenSuit: 'red' });
    playCard(state, 'p1', 'blue-3');
    playCard(state, 'p2', 'green-4');
    expect(state.phase).toBe('resolving_puppeteer');
    state.pendingEffects = [];
    state.roundTricks.push(state.currentTrick!);
    expect(voidsOfP1()).toEqual([]);
  });

  it('keeps the card memory out of the client view and clears it every round', () => {
    const state = deal([['red-2'], ['red-3'], ['red-4']], 'yellow-5');
    setBids(state, [0, 0, 1]);
    playCard(state, 'p0', 'red-2');
    playCard(state, 'p1', 'red-3');
    playCard(state, 'p2', 'red-4');
    expect(state.roundTricks).toHaveLength(1);
    const view = buildClientGameView(state, 'p0');
    expect('roundTricks' in view).toBe(false);
    expect(view.players[1].botPersonality).toBe('randolph');

    advanceAfterTrickComplete(state);
    markReadyForNextRound(state, 'p0', { rng: createRng(1) });
    expect(state.roundTricks).toEqual([]);
  });
});

describe('Bot personalities', () => {
  it('never bids more than one trick away from the neutral bid', () => {
    const biased = { abdul: 0, lavinia: 0 };
    playBotGames({ games: 8, players: 4, specials: SPECIAL_CARD_IDS, seed: 31 }, (state) => {
      if (state.phase !== 'predicting') return;
      const bids = new BotEvaluator(buildBotObservation(state, state.activePlayerId!)).scoreBids(true);
      const neutral = pickBest(bids).bid;
      for (const id of BOT_PERSONALITY_IDS) {
        const bid = chooseBid(bids, BOT_PERSONALITIES[id]);
        expect(Math.abs(bid - neutral)).toBeLessThanOrEqual(1);
        if (id === 'abdul') biased.abdul += bid - neutral;
        if (id === 'lavinia') biased.lavinia += bid - neutral;
      }
    });
    expect(biased.abdul).toBeGreaterThan(0);
    expect(biased.lavinia).toBeLessThan(0);
  });

  it('only lets style choose between plays that are about equally good', () => {
    let saboteurDeviations = 0;
    playBotGames({ games: 6, players: 5, specials: SPECIAL_CARD_IDS, seed: 41 }, (state, rng) => {
      if (state.phase !== 'playing') return;
      const observation = buildBotObservation(state, state.activePlayerId!);
      const plays = new BotEvaluator(observation).scorePlays();
      const best = pickBest(plays);
      for (const id of BOT_PERSONALITY_IDS) {
        const play = choosePlay(plays, observation, BOT_PERSONALITIES[id], rng);
        const window = id === 'asenath' ? SPITE_WINDOW : id === 'randolph' ? 1e-9 : STYLE_WINDOW;
        expect(play.value).toBeGreaterThanOrEqual(best.value - window - 1e-9);
        if (id === 'asenath' && play !== best) {
          expect(findScoreLeader(observation)).not.toBeNull();
          saboteurDeviations += 1;
        }
      }
    });
    expect(saboteurDeviations).toBeGreaterThan(0);
  });

  it('has exactly one saboteur, who spoils the leader only when it is free', () => {
    const saboteurs = Object.values(BOT_PERSONALITIES).filter((p) => p.traits.spite > 0);
    expect(saboteurs.map((p) => p.id)).toEqual(['asenath']);

    // p1 leads on points and is winning the one trick they need; only the Red 13 takes it away
    const table = (botBid: number) => {
      const state = deal(
        [
          ['red-4', 'blue-2'],
          ['red-9', 'blue-3'],
          ['red-13', 'red-2'],
        ],
        'yellow-5',
        [],
        'asenath'
      );
      setBids(state, [0, 1, botBid]);
      state.players[1].score = 100;
      playCard(state, 'p0', 'red-4');
      playCard(state, 'p1', 'red-9');
      const observation = buildBotObservation(state, 'p2');
      return { observation, plays: new BotEvaluator(observation).scorePlays() };
    };

    const free = table(1);
    const equal = free.plays.map((p) => ({ ...p, value: 10 }));
    expect(choosePlay(equal, free.observation, BOT_PERSONALITIES.asenath, Math.random).card.id).toBe(
      'red-13'
    );
    const costly = table(0);
    expect(
      choosePlay(costly.plays, costly.observation, BOT_PERSONALITIES.asenath, Math.random).card.id
    ).toBe('red-2');
  });

  it('seats unused personalities and recognises bots from older saves by name', () => {
    const rng = createRng(3);
    const seated = createBotTable(8, [], rng).players;
    expect(new Set(seated.slice(0, 7).map((p) => p.botPersonality)).size).toBe(7);
    expect(seated[7].name).toBe('Cultist Bot 8');
    expect(getBotPersonality(seated[7]).id).toBe('randolph');
    expect(getBotPersonality({ name: 'Erich Zann' }).id).toBe('erich');
    expect(pickNextBotPersonality([{ name: 'Herbert West' }], () => 0.6).name).not.toBe(
      'Herbert West'
    );
  });
});

describe('Bot reactions', () => {
  const finishTrick = (state: GameState) => {
    const before = takeReactionSnapshot(state);
    while (state.phase === 'playing') {
      const player = state.players.find((p) => p.id === state.activePlayerId)!;
      playCard(state, player.id, player.hand[0].id, undefined);
    }
    return before;
  };

  it('reacts to bids at the end of a round, at most twice and once per bot', () => {
    const state = deal([['red-2'], ['red-3'], ['red-4'], ['red-5']], 'yellow-5');
    setBids(state, [0, 0, 1, 1]);
    const beforeTrick = finishTrick(state);
    expect(pickBotReactions(beforeTrick, state, createRng(1))).toEqual([]);

    const before = takeReactionSnapshot(state);
    advanceAfterTrickComplete(state);
    const reactions = pickBotReactions(before, state, createRng(1));
    expect(reactions).toHaveLength(2);
    expect(new Set(reactions.map((r) => r.playerId)).size).toBe(2);
    for (const { playerId, mood, emoji } of reactions) {
      const hit = state.players.find((p) => p.id === playerId)!.history[0].hit;
      expect(mood).toBe(hit ? 'bidHit' : 'bidMissed');
      expect(BOT_PERSONALITIES.randolph.emotes[mood]).toContain(emoji);
    }
    // Nothing new happened since
    expect(pickBotReactions(takeReactionSnapshot(state), state)).toEqual([]);
  });

  it('reacts to Dynamite, the Dreamer and the Narrator', () => {
    const boom = deal([['red-2'], ['dynamite'], ['red-4']], 'yellow-5', ['dynamite']);
    setBids(boom, [0, 0, 1]);
    const boomReactions = pickBotReactions(finishTrick(boom), boom, createRng(1));
    expect(boomReactions.map((r) => [r.playerId, r.mood])).toEqual([
      ['p2', 'trickExploded'],
      ['p1', 'trickExploded'],
    ]);

    const dream = deal([['cthulhu'], ['dreamer'], ['red-4']], 'yellow-5', ['cthulhu', 'dreamer']);
    setBids(dream, [1, 0, 1]);
    const dreamReactions = pickBotReactions(finishTrick(dream), dream, createRng(1));
    expect(dreamReactions[0]).toMatchObject({ playerId: 'p1', mood: 'dreamerTriumph' });

    const twist = deal([['red-2'], ['red-3'], ['red-4']], 'yellow-5');
    setBids(twist, [0, 0, 1]);
    const before = takeReactionSnapshot(twist);
    twist.players[2].prediction = 0;
    expect(pickBotReactions(before, twist, createRng(1))).toMatchObject([
      { playerId: 'p2', mood: 'narratorTwist' },
    ]);
  });

  it('lets only the saboteur gloat when the score leader is forced over their bid', () => {
    for (const personality of ['asenath', 'randolph'] as const) {
      const state = deal([['red-9'], ['red-3'], ['red-4']], 'yellow-5', [], personality);
      setBids(state, [0, 0, 1]);
      state.players[0].score = 50;
      const moods = pickBotReactions(finishTrick(state), state, createRng(1)).map((r) => r.mood);
      expect(moods).toEqual(personality === 'asenath' ? ['sabotage', 'sabotage'] : []);
    }
  });
});

describe('Full all-bot games', () => {
  it.each([3, 4, 5, 6, 7, 8])('finishes with %i players and all nine specials', (players) => {
    const report = runSelfPlay({ games: 3, players, specials: SPECIAL_CARD_IDS, seed: 51 });
    expect(report.dominatedNarratorChoices).toBe(0);
    expect(report.overall.hitRate).toBeGreaterThan(0.45);
  });
});
