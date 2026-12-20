import { buildBotObservation } from './botKnowledge.js';
import { BotEvaluator, pickBest } from './botStrategy.js';
import {
  chooseTrumpSuit,
  playCard,
  resolveDeepOneChoice,
  resolveGraveRobberSwap,
  resolveNarratorAdjustment,
  submitPrediction,
  submitPuppeteerPass,
} from './engine.js';
import { Card, GameState, SUITS, Suit } from './types.js';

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

/**
 * Executes a single pending bot action if a bot is currently required to act.
 * Returns true if a bot acted, false otherwise.
 *
 * Bots decide from a BotObservation (public information plus their own hand), so hidden cards never
 * influence a decision.
 */
export function stepBotAction(state: GameState): boolean {
  if (state.phase === 'resolving_puppeteer') {
    const effect = state.pendingEffects[0];
    if (!effect || effect.type !== 'puppeteer') return false;
    const pendingBot = state.players.find(
      (p) => p.isBot && !effect.selections[p.id] && p.hand.length > 0
    );
    if (!pendingBot) return false;

    const obs = buildBotObservation(state, pendingBot.id);
    const passes = new BotEvaluator(obs).scorePasses(state.nextTrickLeaderId === pendingBot.id);
    const pass = pickBest(passes);
    submitPuppeteerPass(state, pendingBot.id, pass.card.id);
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
      const hasNumberCards = bot.hand.some((c) => c.kind === 'number');
      resolveDeepOneChoice(state, bot.id, hasNumberCards ? pickBestSuitForHand(bot.hand) : null);
      return true;
    }

    case 'predicting': {
      const evaluator = new BotEvaluator(buildBotObservation(state, bot.id));
      const bids = evaluator.scoreBids(state.settings.enforcePredictionRestriction);
      submitPrediction(state, bot.id, pickBest(bids).bid);
      return true;
    }

    case 'playing': {
      const obs = buildBotObservation(state, bot.id);
      const plays = new BotEvaluator(obs).scorePlays();
      const play = pickBest(plays);
      playCard(state, bot.id, play.card.id, play.choice);
      return true;
    }

    case 'resolving_narrator': {
      const evaluator = new BotEvaluator(buildBotObservation(state, bot.id));
      const narratorsAfter = state.pendingEffects.filter((e) => e.type === 'narrator').length - 1;
      const choice = pickBest(evaluator.scoreNarratorDeltas(narratorsAfter));
      resolveNarratorAdjustment(state, bot.id, choice.delta);
      return true;
    }

    case 'resolving_grave_robber': {
      const effect = state.pendingEffects[0];
      if (!effect || effect.type !== 'grave_robber' || !state.currentTrick) return false;
      const evaluator = new BotEvaluator(buildBotObservation(state, bot.id));
      const swap = pickBest(
        evaluator.scoreSwaps(effect.sourceCardId, state.nextTrickLeaderId === bot.id)
      );
      resolveGraveRobberSwap(state, bot.id, swap.give.id, swap.take.id);
      return true;
    }

    default:
      return false;
  }
}
