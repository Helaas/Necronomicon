import { describe, expect, it } from 'vitest';
import { stepBotAction } from '../src/shared/bot.js';
import {
  buildDeck,
  getOfficialMaxRounds,
  normalizeSpecialCards,
} from '../src/shared/cards.js';
import {
  addPlayerToLobby,
  advanceAfterTrickComplete,
  beginRound,
  buildClientGameView,
  chooseTrumpSuit,
  createInitialGameState,
  markReadyForNextRound,
  playCard,
  resolveDeepOneChoice,
  resolveGraveRobberSwap,
  resolveNarratorAdjustment,
  startGame,
  submitPrediction,
  submitPuppeteerPass,
  updateSettings,
} from '../src/shared/engine.js';
import {
  calculateRoundScoreDelta,
  canPlayCard,
  evaluateTrickOutcome,
} from '../src/shared/rules.js';
import { Card, SPECIAL_CARD_IDS } from '../src/shared/types.js';

function c(kind: Card['kind'], suit?: Card['suit'], rank?: number, idSuffix = ''): Card {
  if (kind === 'number') {
    return { id: `${suit}-${rank}${idSuffix}`, kind: 'number', suit, rank };
  }
  return { id: `${kind}${idSuffix}`, kind };
}

function makeThreePlayerGame(specials: typeof SPECIAL_CARD_IDS[number][] = []) {
  const state = createInitialGameState('TEST', 'p1', 'Henry');
  addPlayerToLobby(state, 'p2', 'Anya');
  addPlayerToLobby(state, 'p3', 'Freya');
  if (specials.length > 0) {
    updateSettings(state, 'p1', { specialCards: [...specials] });
  }
  return state;
}

describe('Necronomicon Deck, Setup, and Scoring Rules', () => {
  it('builds 60 base cards for 3-6 players and 56 cards for 7-8 players', () => {
    expect(buildDeck(3, []).length).toBe(60);
    expect(buildDeck(6, []).length).toBe(60);
    expect(buildDeck(7, []).length).toBe(56);
    expect(buildDeck(8, []).length).toBe(56);
    expect(buildDeck(4, [...SPECIAL_CARD_IDS]).length).toBe(69);

    expect(getOfficialMaxRounds(3)).toBe(20);
    expect(getOfficialMaxRounds(4)).toBe(15);
    expect(getOfficialMaxRounds(5)).toBe(12);
    expect(getOfficialMaxRounds(6)).toBe(10);
    expect(getOfficialMaxRounds(7)).toBe(8);
    expect(getOfficialMaxRounds(8)).toBe(7);
  });

  it('always pairs Cthulhu and Dreamer together', () => {
    expect(normalizeSpecialCards(['cthulhu']).sort()).toEqual(['cthulhu', 'dreamer']);
    expect(normalizeSpecialCards(['dreamer']).sort()).toEqual(['cthulhu', 'dreamer']);
  });

  it('matches the rulebook scoring examples (Freya 0/0, Henry 2/2, Anya 1/2)', () => {
    expect(calculateRoundScoreDelta(0, 0)).toBe(20);
    expect(calculateRoundScoreDelta(2, 2)).toBe(40);
    expect(calculateRoundScoreDelta(2, 1)).toBe(-10);
    expect(calculateRoundScoreDelta(1, 3)).toBe(-20);
  });
});

describe('Base Game Trick-Taking, Predictions, and Suit Following', () => {
  it('enforces the total-predictions != round-tricks rule on the final predictor', () => {
    const state = makeThreePlayerGame();
    startGame(state, 'p1', { initialDealerIndex: 2 }); // Freya (p3) is dealer; Henry (p1) predicts first
    beginRound(state, 3, 2, {
      deckOverride: [
        c('number', 'blue', 5),
        c('number', 'blue', 3),
        c('number', 'blue', 7),
        c('number', 'red', 7),
        c('number', 'red', 9),
        c('lunatic', undefined, undefined, '-1'),
        c('number', 'green', 4),
        c('number', 'yellow', 8),
        c('necromancer', undefined, undefined, '-1'),
        // Trump card on deck:
        c('number', 'red', 10),
      ],
    });

    expect(state.trumpSuit).toBe('red');
    expect(state.activePlayerId).toBe('p1'); // Henry left of Freya

    submitPrediction(state, 'p1', 2); // Henry: 2
    submitPrediction(state, 'p2', 1); // Anya: 1 (sum = 3 in round 3!)
    // Freya cannot predict 0 because 2 + 1 + 0 === 3!
    expect(() => submitPrediction(state, 'p3', 0)).toThrow(/cannot equal 3/i);
    submitPrediction(state, 'p3', 1); // total = 4 != 3 -> allowed!
    expect(state.phase).toBe('playing');
  });

  it('enforces suit following while allowing Lunatics/Necromancers anytime, and handles Lunatic lead suit locking', () => {
    const state = makeThreePlayerGame();
    startGame(state, 'p1', { initialDealerIndex: 2 });
    // Deal 2 cards each (order: p1, p2, p3, p1, p2, p3)
    beginRound(state, 2, 2, {
      deckOverride: [
        c('lunatic', undefined, undefined, '-1'), // p1
        c('number', 'red', 7), // p2
        c('number', 'red', 3), // p3
        c('number', 'blue', 5), // p1
        c('number', 'green', 12), // p2
        c('number', 'green', 11), // p3
        c('lunatic', undefined, undefined, '-2'), // trump reveal -> no trump!
      ],
    });

    expect(state.trumpSuit).toBeNull();
    submitPrediction(state, 'p1', 0);
    submitPrediction(state, 'p2', 1);
    submitPrediction(state, 'p3', 0);

    // Trick 1: Henry (p1) leads with Lunatic; Anya (p2) plays Red 7; Freya (p3) MUST follow Red!
    playCard(state, 'p1', 'lunatic-1');
    expect(state.currentTrick?.leadSuit).toBeNull();

    playCard(state, 'p2', 'red-7');
    expect(state.currentTrick?.leadSuit).toBe('red');

    // Freya has red-3 and green-11 -> cannot play green-11!
    expect(canPlayCard(c('number', 'green', 11), state.players[2].hand, state.currentTrick).allowed).toBe(false);
    expect(() => playCard(state, 'p3', 'green-11')).toThrow(/follow the lead suit/i);

    playCard(state, 'p3', 'red-3');
    expect(state.phase).toBe('trick_complete');
    expect(state.lastCompletedTrick?.winnerId).toBe('p2'); // Anya wins with Red 7!
  });
  it('prompts the dealer to choose trump suit when a Necromancer is revealed', () => {
    const state = makeThreePlayerGame();
    startGame(state, 'p1', { initialDealerIndex: 0 });
    beginRound(state, 1, 0, {
      deckOverride: [
        c('number', 'blue', 4),
        c('number', 'red', 8),
        c('number', 'green', 9),
        c('necromancer', undefined, undefined, '-1'), // revealed trump card!
      ],
    });

    expect(state.phase).toBe('choosing_trump');
    expect(state.activePlayerId).toBe('p1');
    chooseTrumpSuit(state, 'p1', 'green');
    expect(state.trumpSuit).toBe('green');
    expect(state.phase).toBe('predicting');
  });

  it('frees subsequent players from following suit once a Necromancer is played mid-trick', () => {
    const state = makeThreePlayerGame();
    startGame(state, 'p1', { initialDealerIndex: 2 }); // p1 leads
    beginRound(state, 2, 2, {
      deckOverride: [
        c('number', 'yellow', 1), // p1 card 1 (leads Yellow!)
        c('necromancer', undefined, undefined, '-1'), // p2 card 1 (mid-trick Necromancer!)
        c('number', 'yellow', 8), // p3 card 1 (holds Yellow 8...)
        c('number', 'red', 5), // p1 card 2
        c('number', 'green', 6), // p2 card 2
        c('number', 'blue', 12), // p3 card 2 (...AND Blue 12!)
        c('number', 'red', 2), // trump
      ],
    });

    submitPrediction(state, 'p1', 0);
    submitPrediction(state, 'p2', 1);
    submitPrediction(state, 'p3', 0);

    // p1 leads Yellow 1 -> Yellow is temporarily required
    playCard(state, 'p1', 'yellow-1');
    expect(state.currentTrick?.leadSuit).toBe('yellow');
    expect(state.currentTrick?.suitLockedFree).toBe(false);

    // p2 plays Necromancer mid-trick -> breaks suit requirement for p3!
    playCard(state, 'p2', 'necromancer-1');
    expect(state.currentTrick?.suitLockedFree).toBe(true);

    // p3 holds Yellow 8 AND Blue 12, and is now allowed to play Blue 12!
    expect(
      canPlayCard(c('number', 'blue', 12), state.players[2].hand, state.currentTrick)
        .allowed
    ).toBe(true);
    playCard(state, 'p3', 'blue-12');
    expect(state.lastCompletedTrick?.winnerId).toBe('p2');
  });
});

describe('All 9 Expanded Special Cards', () => {
  it('frees subsequent players from following suit after mid-trick Cthulhu or Shoggoth-as-Necromancer, but NOT Shoggoth-as-Lunatic', () => {
    // 1. Shoggoth as Necromancer mid-trick unlocks free play
    const shogNecroGame = makeThreePlayerGame(['shoggoth']);
    startGame(shogNecroGame, 'p1', { initialDealerIndex: 2 });
    beginRound(shogNecroGame, 2, 2, {
      deckOverride: [
        c('number', 'yellow', 4), // p1
        c('shoggoth'), // p2
        c('number', 'yellow', 9), // p3
        c('number', 'red', 3), // p1
        c('number', 'green', 7), // p2
        c('number', 'blue', 11), // p3
        c('number', 'red', 10),
      ],
    });
    submitPrediction(shogNecroGame, 'p1', 0);
    submitPrediction(shogNecroGame, 'p2', 1);
    submitPrediction(shogNecroGame, 'p3', 0);

    playCard(shogNecroGame, 'p1', 'yellow-4');
    playCard(shogNecroGame, 'p2', 'shoggoth', { shoggothAs: 'necromancer' });
    expect(shogNecroGame.currentTrick?.suitLockedFree).toBe(true);
    // p3 can play Blue 11 despite holding Yellow 9!
    playCard(shogNecroGame, 'p3', 'blue-11');
    expect(shogNecroGame.lastCompletedTrick?.winnerId).toBe('p2');

    // 2. Shoggoth as Lunatic mid-trick does NOT unlock free play
    const shogLunGame = makeThreePlayerGame(['shoggoth']);
    startGame(shogLunGame, 'p1', { initialDealerIndex: 2 });
    beginRound(shogLunGame, 2, 2, {
      deckOverride: [
        c('number', 'yellow', 4), // p1
        c('shoggoth'), // p2
        c('number', 'yellow', 9), // p3
        c('number', 'red', 3), // p1
        c('number', 'green', 7), // p2
        c('number', 'blue', 11), // p3
        c('number', 'red', 10),
      ],
    });
    submitPrediction(shogLunGame, 'p1', 0);
    submitPrediction(shogLunGame, 'p2', 0);
    submitPrediction(shogLunGame, 'p3', 1);

    playCard(shogLunGame, 'p1', 'yellow-4');
    playCard(shogLunGame, 'p2', 'shoggoth', { shoggothAs: 'lunatic' });
    expect(shogLunGame.currentTrick?.suitLockedFree).toBe(false);
    expect(() => playCard(shogLunGame, 'p3', 'blue-11')).toThrow(/follow the lead suit/i);

    // 3. Cthulhu mid-trick unlocks free play
    const cthulhuGame = makeThreePlayerGame(['cthulhu', 'dreamer']);
    startGame(cthulhuGame, 'p1', { initialDealerIndex: 2 });
    beginRound(cthulhuGame, 2, 2, {
      deckOverride: [
        c('number', 'yellow', 4), // p1
        c('cthulhu'), // p2
        c('number', 'yellow', 9), // p3
        c('number', 'red', 3), // p1
        c('number', 'green', 7), // p2
        c('number', 'blue', 11), // p3
        c('number', 'red', 10),
      ],
    });
    submitPrediction(cthulhuGame, 'p1', 0);
    submitPrediction(cthulhuGame, 'p2', 1);
    submitPrediction(cthulhuGame, 'p3', 0);

    playCard(cthulhuGame, 'p1', 'yellow-4');
    playCard(cthulhuGame, 'p2', 'cthulhu');
    expect(cthulhuGame.currentTrick?.suitLockedFree).toBe(true);
    playCard(cthulhuGame, 'p3', 'blue-11');
    expect(cthulhuGame.lastCompletedTrick?.winnerId).toBe('p2');
  });
  it('Dreamer beats Cthulhu when both are in the same trick, while Cthulhu beats Necromancer otherwise', () => {
    const cthulhuOnly = evaluateTrickOutcome(
      [
        {
          playerId: 'p1',
          card: c('necromancer', undefined, undefined, '-1'),
          effective: { kind: 'necromancer' },
        },
        {
          playerId: 'p2',
          card: c('cthulhu'),
          effective: { kind: 'cthulhu' },
        },
      ],
      'red',
      null
    );
    expect(cthulhuOnly.winnerId).toBe('p2');

    const withDreamer = evaluateTrickOutcome(
      [
        {
          playerId: 'p1',
          card: c('necromancer', undefined, undefined, '-1'),
          effective: { kind: 'necromancer' },
        },
        {
          playerId: 'p2',
          card: c('cthulhu'),
          effective: { kind: 'cthulhu' },
        },
        {
          playerId: 'p3',
          card: c('dreamer'),
          effective: { kind: 'dreamer' },
        },
      ],
      'red',
      null
    );
    expect(withDreamer.winnerId).toBe('p3');
  });

  it('Shoggoth acts as either Necromancer or Lunatic based on player announcement', () => {
    const state = makeThreePlayerGame(['shoggoth']);
    startGame(state, 'p1', { initialDealerIndex: 2 });
    beginRound(state, 1, 2, {
      deckOverride: [
        c('shoggoth'), // p1
        c('number', 'red', 13), // p2
        c('number', 'red', 10), // p3
        c('number', 'red', 2), // trump = red
      ],
    });
    submitPrediction(state, 'p1', 1);
    submitPrediction(state, 'p2', 1);
    submitPrediction(state, 'p3', 0);

    playCard(state, 'p1', 'shoggoth', { shoggothAs: 'necromancer' });
    playCard(state, 'p2', 'red-13');
    playCard(state, 'p3', 'red-10');

    expect(state.lastCompletedTrick?.winnerId).toBe('p1');
  });

  it('Deep One exchanges for the revealed trump card before predictions, and Doppelgänger copies the originally revealed trump card', () => {
    const state = makeThreePlayerGame(['deep_one', 'doppelganger']);
    startGame(state, 'p1', { initialDealerIndex: 2 });
    beginRound(state, 1, 2, {
      deckOverride: [
        c('deep_one'), // p1 gets Deep One!
        c('doppelganger'), // p2 gets Doppelgänger!
        c('number', 'green', 9), // p3
        c('number', 'blue', 12), // revealed trump card!
      ],
    });

    // Deep One triggers automatically before predictions!
    expect(state.phase).toBe('deep_one_trigger');
    expect(state.activePlayerId).toBe('p1');
    // p1 now holds blue-12, and Deep One is on top of the deck, while Doppelgänger still targets blue-12
    expect(state.players[0].hand.some((card) => card.id === 'blue-12')).toBe(true);
    expect(state.trumpCardOnDeck?.kind).toBe('deep_one');
    expect(state.doppelgangerTarget?.id).toBe('blue-12');
    // Other players can see via deepOneSwap exactly which player received which card
    const observerViewBeforeChoice = buildClientGameView(state, 'p3');
    expect(observerViewBeforeChoice.deepOneSwap).toEqual({
      playerId: 'p1',
      takenCard: { id: 'blue-12', kind: 'number', suit: 'blue', rank: 12 },
    });

    // p1 chooses No Trumps
    resolveDeepOneChoice(state, 'p1', null);
    expect(state.trumpSuit).toBeNull();
    expect(state.phase).toBe('predicting');
    expect(buildClientGameView(state, 'p3').deepOneSwap).toEqual({
      playerId: 'p1',
      takenCard: { id: 'blue-12', kind: 'number', suit: 'blue', rank: 12 },
      chosenSuit: null,
    });

    submitPrediction(state, 'p1', 1);
    submitPrediction(state, 'p2', 1);
    submitPrediction(state, 'p3', 0);

    // Both p1 (blue-12) and p2 (doppelganger copying blue-12) play into the trick; first played wins ties!
    playCard(state, 'p1', 'blue-12');
    playCard(state, 'p2', 'doppelganger');
    playCard(state, 'p3', 'green-9');
    expect(state.lastCompletedTrick?.winnerId).toBe('p1');
  });

  it('re-reveals a new trump card if Deep One is flipped on the deck while Doppelgänger is in play', () => {
    const state = makeThreePlayerGame(['deep_one', 'doppelganger']);
    startGame(state, 'p1', { initialDealerIndex: 2 });
    beginRound(state, 1, 2, {
      deckOverride: [
        c('doppelganger'), // p1
        c('number', 'red', 4), // p2
        c('number', 'red', 6), // p3
        c('deep_one'), // 1st revealed -> skipped because Doppelgänger is in play!
        c('number', 'yellow', 11), // 2nd revealed -> becomes trump & Doppelgänger target!
      ],
    });

    expect(state.trumpSuit).toBe('yellow');
    expect(state.doppelgangerTarget?.id).toBe('yellow-11');
  });

  it('resolves Dynamite + Unreliable Narrator + Puppeteer + Grave Robber in exact rulebook order without cancelling effects', () => {
    const state = createInitialGameState('EPIC', 'p1', 'Henry');
    addPlayerToLobby(state, 'p2', 'Anya');
    addPlayerToLobby(state, 'p3', 'Freya');
    addPlayerToLobby(state, 'p4', 'Carter');
    updateSettings(state, 'p1', {
      specialCards: ['dynamite', 'unreliable_narrator', 'puppeteer', 'grave_robber'],
    });

    startGame(state, 'p1', { initialDealerIndex: 3 });
    // Round 2 (2 cards each -> Puppeteer and Grave Robber MUST trigger after Trick 1!)
    beginRound(state, 2, 3, {
      deckOverride: [
        // Card 1 for p1, p2, p3, p4:
        c('puppeteer'), // p1 (7.5)
        c('unreliable_narrator'), // p2 (9.75 -> highest if both choose Red!)
        c('dynamite'), // p3 (explodes trick, nobody wins, p2 is would-be winner!)
        c('grave_robber'), // p4 (scavenges after Narrator & Puppeteer!)
        // Card 2 for p1, p2, p3, p4:
        c('number', 'blue', 2), // p1
        c('number', 'green', 3), // p2
        c('number', 'yellow', 4), // p3
        c('number', 'red', 5), // p4
        // Trump card:
        c('number', 'red', 1),
      ],
    });

    submitPrediction(state, 'p1', 1);
    submitPrediction(state, 'p2', 1);
    submitPrediction(state, 'p3', 0);
    submitPrediction(state, 'p4', 1);

    playCard(state, 'p1', 'puppeteer', { chosenSuit: 'red' }); // Red 7.5
    playCard(state, 'p2', 'unreliable_narrator', { chosenSuit: 'red' }); // Red 9.75 (would-be winner!)
    playCard(state, 'p3', 'dynamite');
    playCard(state, 'p4', 'grave_robber');

    // Trick exploded -> nobody gained a trick, p2 is would-be winner (recorded in dynamitedWins) & next leader
    expect(state.players.every((p) => p.tricksWon === 0)).toBe(true);
    expect(state.players[1].dynamitedWins).toBe(1);
    expect(state.dynamitedTricksInRound).toBe(1);
    expect(state.nextTrickLeaderId).toBe('p2');

    // Step 1: Unreliable Narrator prompts p2 (would-be winner)
    expect(state.phase).toBe('resolving_narrator');
    expect(state.activePlayerId).toBe('p2');
    resolveNarratorAdjustment(state, 'p2', -1);
    expect(state.players[1].prediction).toBe(0);

    // Step 2: Puppeteer simultaneous card pass to the left (p1->p2, p2->p3, p3->p4, p4->p1)
    expect(state.phase).toBe('resolving_puppeteer');
    submitPuppeteerPass(state, 'p1', 'blue-2');
    submitPuppeteerPass(state, 'p2', 'green-3');
    submitPuppeteerPass(state, 'p3', 'yellow-4');
    submitPuppeteerPass(state, 'p4', 'red-5');

    // Now p4 received yellow-4 from p3!
    expect(state.players[3].hand.map((card) => card.id)).toEqual(['yellow-4']);

    // Step 3: Grave Robber prompts p4 to swap hand card with a trick card (cannot take grave_robber itself)
    expect(state.phase).toBe('resolving_grave_robber');
    expect(state.activePlayerId).toBe('p4');
    expect(() =>
      resolveGraveRobberSwap(state, 'p4', 'yellow-4', 'grave_robber')
    ).toThrow(/cannot take the Grave Robber/i);

    resolveGraveRobberSwap(state, 'p4', 'yellow-4', 'unreliable_narrator');
    expect(state.players[3].hand.map((card) => card.id)).toEqual([
      'unreliable_narrator',
    ]);

    expect(state.phase).toBe('trick_complete');
    advanceAfterTrickComplete(state);
    expect(state.phase).toBe('playing');
    expect(state.activePlayerId).toBe('p2'); // Would-be winner leads Trick 2!
  });

  it('completes a full multi-round game with AI bots and all 9 special cards without errors and hides private hands', () => {
    const state = createInitialGameState('BOTS', 'b1', 'Bot 1');
    state.players[0].isBot = true;
    addPlayerToLobby(state, 'b2', 'Bot 2', true);
    addPlayerToLobby(state, 'b3', 'Bot 3', true);
    addPlayerToLobby(state, 'b4', 'Bot 4', true);
    updateSettings(state, 'b1', {
      specialCards: [...SPECIAL_CARD_IDS],
      customMaxRounds: 5,
    });

    startGame(state, 'b1');

    // Verify client view hides opponents' cards
    const p1View = buildClientGameView(state, 'b1');
    expect(p1View.yourHand.length).toBeGreaterThanOrEqual(0);
    expect((p1View.players[1] as unknown as { hand?: unknown }).hand).toBeUndefined();

    let safetyCounter = 0;
    while (state.phase !== 'game_over' && safetyCounter < 2000) {
      safetyCounter++;
      if (state.phase === 'trick_complete') {
        advanceAfterTrickComplete(state);
      } else if (state.phase === 'round_summary') {
        markReadyForNextRound(state, 'b1', { forceByHost: true });
      } else {
        const acted = stepBotAction(state);
        expect(acted).toBe(true);
      }
    }

    expect(state.phase).toBe('game_over');
    expect(state.winnerIds.length).toBeGreaterThanOrEqual(1);
    expect(state.players.every((p) => p.history.length === 5)).toBe(true);
  });

  it('AI bots do not waste a 2nd Necromancer on an already-claimed Necromancer trick when needing wins, and safely slough dangerous high cards when ducking', () => {
    const state = createInitialGameState('SMRT', 'p1', 'Human');
    addPlayerToLobby(state, 'b2', 'Bot Needs Win', true);
    addPlayerToLobby(state, 'b3', 'Bot Ducking', true);
    startGame(state, 'p1', { initialDealerIndex: 2 }); // p1 leads Trick 1

    beginRound(state, 2, 2, {
      deckOverride: [
        c('necromancer', undefined, undefined, '-1'), // p1 card 1 (leads Necromancer!)
        c('necromancer', undefined, undefined, '-2'), // b2 card 1 (holds Necromancer + Blue 3, needs 1 win!)
        c('necromancer', undefined, undefined, '-3'), // b3 card 1 (holds Necromancer + Lunatic, bid 0!)
        c('number', 'green', 5), // p1 card 2
        c('number', 'blue', 3), // b2 card 2
        c('lunatic', undefined, undefined, '-1'), // b3 card 2
        c('number', 'red', 10), // trump = red
      ],
    });

    submitPrediction(state, 'p1', 1);
    submitPrediction(state, 'b2', 1); // b2 WANTS 1 trick!
    submitPrediction(state, 'b3', 1); // override b3 prediction to 0 right below to test ducking
    state.players[2].prediction = 0;

    // p1 leads Necromancer-1 -> guaranteed to win Trick 1!
    playCard(state, 'p1', 'necromancer-1');

    // b2 wants 1 trick, sees Trick 1 is unwinnable, so b2 MUST save necromancer-2 and slough blue-3!
    expect(stepBotAction(state)).toBe(true);
    expect(state.currentTrick?.cards[1].card.id).toBe('blue-3');
    expect(state.players[1].hand.map((card) => card.id)).toEqual([
      'necromancer-2',
    ]);

    // b3 wants 0 tricks, sees necromancer-3 safely loses underneath necromancer-1, so b3 dumps necromancer-3 and keeps lunatic-1!
    expect(stepBotAction(state)).toBe(true);
    expect(state.lastCompletedTrick?.cards[2].card.id).toBe('necromancer-3');
    expect(state.players[2].hand.map((card) => card.id)).toEqual(['lunatic-1']);
  });
});
