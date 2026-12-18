import {
  canPlayCard,
  getForbiddenPrediction,
  getRequiredChoiceType,
  resolveBaseCard,
} from './rules.js';
import {
  chooseTrumpSuit,
  playCard,
  resolveDeepOneChoice,
  resolveGraveRobberSwap,
  resolveNarratorAdjustment,
  submitPrediction,
  submitPuppeteerPass,
} from './engine.js';
import { Card, GameState, PlayCardChoice, PlayerState, SUITS, Suit } from './types.js';

const BOT_NAMES = [
  'Abdul Alhazred',
  'Lavinia Whateley',
  'Randolph Carter',
  'Asenath Waite',
  'Herbert West',
  'Keziah Mason',
  'Erich Zann',
];

export function pickNextBotName(existingNames: string[]): string {
  for (const candidate of BOT_NAMES) {
    if (!existingNames.includes(candidate)) {
      return candidate;
    }
  }
  return `Cultist Bot ${existingNames.length + 1}`;
}

function pickBestSuitForHand(hand: Card[]): Suit {
  const scores: Record<Suit, number> = {
    red: 0,
    blue: 0,
    green: 0,
    yellow: 0,
  };
  for (const c of hand) {
    if (c.kind === 'number' && c.suit) {
      scores[c.suit] += (c.rank ?? 0) + 5;
    }
  }
  let best: Suit = 'red';
  for (const s of SUITS) {
    if (scores[s] > scores[best]) {
      best = s;
    }
  }
  return best;
}

function estimateCardStrength(
  card: Card,
  trumpSuit: Suit | null,
  doppelgangerTarget: Card | null
): number {
  const { targetCard } = resolveBaseCard(card, doppelgangerTarget);
  switch (targetCard.kind) {
    case 'cthulhu':
      return 100;
    case 'necromancer':
      return 90;
    case 'shoggoth':
      return 75;
    case 'unreliable_narrator':
      return trumpSuit ? 62 : 52;
    case 'puppeteer':
      return trumpSuit ? 55 : 45;
    case 'number': {
      const rank = targetCard.rank ?? 1;
      if (trumpSuit && targetCard.suit === trumpSuit) {
        return 45 + rank * 3;
      }
      return rank * 3;
    }
    case 'dynamite':
      return 20;
    case 'lunatic':
      return 5;
    case 'dreamer':
      return 4;
    case 'grave_robber':
      return 2;
    default:
      return 10;
  }
}

function computeBotPrediction(state: GameState, bot: PlayerState): number {
  let expected = 0;
  for (const c of bot.hand) {
    const { targetCard } = resolveBaseCard(c, state.doppelgangerTarget);
    if (targetCard.kind === 'cthulhu' || targetCard.kind === 'necromancer') {
      expected += 0.92;
    } else if (targetCard.kind === 'shoggoth') {
      expected += 0.65;
    } else if (targetCard.kind === 'unreliable_narrator') {
      expected += 0.55;
    } else if (targetCard.kind === 'puppeteer') {
      expected += 0.35;
    } else if (targetCard.kind === 'number') {
      const r = targetCard.rank ?? 1;
      if (state.trumpSuit && targetCard.suit === state.trumpSuit) {
        if (r >= 10) expected += 0.85;
        else if (r >= 6) expected += 0.55;
        else expected += 0.28;
      } else if (r >= 12) {
        expected += Math.max(0.25, 0.7 - state.players.length * 0.06);
      } else if (r >= 10) {
        expected += 0.25;
      }
    }
  }

  let target = Math.max(0, Math.min(state.round, Math.round(expected)));
  const predictedSoFar = state.players.filter((p) => p.prediction !== null).length;
  const isLast = predictedSoFar === state.players.length - 1;
  const forbidden = getForbiddenPrediction(
    state.round,
    state.players.map((p) => p.prediction),
    isLast,
    state.settings.enforcePredictionRestriction
  );

  if (forbidden !== null && target === forbidden) {
    if (expected >= target && target + 1 <= state.round) {
      target += 1;
    } else if (target - 1 >= 0) {
      target -= 1;
    } else {
      target += 1;
    }
  }

  return target;
}

/**
 * Executes a single pending bot action if a bot is currently required to act.
 * Returns true if a bot acted, false otherwise.
 */
export function stepBotAction(state: GameState): boolean {
  if (state.phase === 'resolving_puppeteer') {
    const effect = state.pendingEffects[0];
    if (!effect || effect.type !== 'puppeteer') return false;
    const pendingBot = state.players.find(
      (p) => p.isBot && !effect.selections[p.id] && p.hand.length > 0
    );
    if (!pendingBot) return false;

    const wantsTricks = (pendingBot.prediction ?? 0) > pendingBot.tricksWon;
    const sorted = [...pendingBot.hand].sort(
      (a, b) =>
        estimateCardStrength(a, state.trumpSuit, state.doppelgangerTarget) -
        estimateCardStrength(b, state.trumpSuit, state.doppelgangerTarget)
    );
    // Pass weakest card if trying to win tricks, or an awkward mid-high card if trying to duck
    const cardToPass = wantsTricks ? sorted[0] : sorted[sorted.length - 1];
    submitPuppeteerPass(state, pendingBot.id, cardToPass.id);
    return true;
  }

  if (!state.activePlayerId) return false;
  const bot = state.players.find((p) => p.id === state.activePlayerId);
  if (!bot || !bot.isBot) return false;

  switch (state.phase) {
    case 'choosing_trump': {
      chooseTrumpSuit(state, bot.id, pickBestSuitForHand(bot.hand));
      return true;
    }

    case 'deep_one_trigger': {
      const suitedCount = bot.hand.filter((c) => c.kind === 'number').length;
      if (suitedCount === 0) {
        resolveDeepOneChoice(state, bot.id, null);
      } else {
        resolveDeepOneChoice(state, bot.id, pickBestSuitForHand(bot.hand));
      }
      return true;
    }

    case 'predicting': {
      const pred = computeBotPrediction(state, bot);
      submitPrediction(state, bot.id, pred);
      return true;
    }

    case 'playing': {
      const trick = state.currentTrick!;
      const playable = bot.hand.filter((c) => canPlayCard(c, bot.hand, trick).allowed);
      const wantsMoreTricks = (bot.prediction ?? 0) > bot.tricksWon;

      const ranked = [...playable].sort(
        (a, b) =>
          estimateCardStrength(a, state.trumpSuit, state.doppelgangerTarget) -
          estimateCardStrength(b, state.trumpSuit, state.doppelgangerTarget)
      );

      // Special case: if Cthulhu is already in the trick and bot holds Dreamer!
      const cthulhuInTrick = trick.cards.some((c) => c.effective.kind === 'cthulhu');
      const dreamerCard = playable.find((c) => {
        const { targetCard } = resolveBaseCard(c, state.doppelgangerTarget);
        return targetCard.kind === 'dreamer';
      });

      let chosenCard: Card;
      if (cthulhuInTrick && dreamerCard && wantsMoreTricks) {
        chosenCard = dreamerCard;
      } else if (wantsMoreTricks) {
        chosenCard = ranked[ranked.length - 1];
      } else {
        chosenCard = ranked[0];
      }

      const choiceType = getRequiredChoiceType(chosenCard, state.doppelgangerTarget);
      let choice: PlayCardChoice | undefined;
      if (choiceType === 'shoggoth') {
        choice = { shoggothAs: wantsMoreTricks ? 'necromancer' : 'lunatic' };
      } else if (choiceType === 'suit') {
        if (wantsMoreTricks) {
          choice = {
            chosenSuit:
              state.trumpSuit ?? trick.leadSuit ?? pickBestSuitForHand(bot.hand),
          };
        } else {
          const nonTrump =
            SUITS.find((s) => s !== state.trumpSuit && s !== trick.leadSuit) ?? 'red';
          choice = { chosenSuit: nonTrump };
        }
      }

      playCard(state, bot.id, chosenCard.id, choice);
      return true;
    }

    case 'resolving_narrator': {
      const currentPred = bot.prediction ?? 0;
      const remainingPossible = bot.hand.length;
      let delta: 1 | -1;
      if (currentPred <= 0) {
        delta = 1;
      } else if (currentPred >= state.round) {
        delta = -1;
      } else if (bot.tricksWon > currentPred) {
        delta = 1;
      } else if (bot.tricksWon + remainingPossible < currentPred) {
        delta = -1;
      } else {
        delta = bot.tricksWon >= currentPred ? -1 : 1;
      }
      resolveNarratorAdjustment(state, bot.id, delta);
      return true;
    }

    case 'resolving_grave_robber': {
      const effect = state.pendingEffects[0];
      if (!effect || effect.type !== 'grave_robber' || !state.currentTrick) return false;
      const wantsTricks = (bot.prediction ?? 0) > bot.tricksWon;
      const eligibleTrickCards = state.currentTrick.cards
        .map((c) => c.card)
        .filter((c) => c.id !== effect.sourceCardId && c.id !== 'grave_robber');

      const sortedHand = [...bot.hand].sort(
        (a, b) =>
          estimateCardStrength(a, state.trumpSuit, state.doppelgangerTarget) -
          estimateCardStrength(b, state.trumpSuit, state.doppelgangerTarget)
      );
      const sortedTrick = [...eligibleTrickCards].sort(
        (a, b) =>
          estimateCardStrength(a, state.trumpSuit, state.doppelgangerTarget) -
          estimateCardStrength(b, state.trumpSuit, state.doppelgangerTarget)
      );

      const giveCard = wantsTricks
        ? sortedHand[0]
        : sortedHand[sortedHand.length - 1];
      const takeCard = wantsTricks
        ? sortedTrick[sortedTrick.length - 1]
        : sortedTrick[0];

      resolveGraveRobberSwap(state, bot.id, giveCard.id, takeCard.id);
      return true;
    }

    default:
      return false;
  }
}
