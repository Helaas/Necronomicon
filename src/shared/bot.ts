import {
  canPlayCard,
  computeEffectiveCardProps,
  evaluateTrickOutcome,
  getForbiddenPrediction,
  getRequiredChoiceType,
  resolveBaseCard,
  updateTrickLeadState,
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
import {
  Card,
  GameState,
  PlayCardChoice,
  PlayedTrickCard,
  PlayerState,
  SUITS,
  Suit,
  TrickState,
} from './types.js';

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
      return 84;
    case 'unreliable_narrator':
      return trumpSuit ? 62 : 52;
    case 'puppeteer':
      return trumpSuit ? 55 : 45;
    case 'number': {
      const rank = targetCard.rank ?? 1;
      if (trumpSuit && targetCard.suit === trumpSuit) {
        return 45 + rank * 3;
      }
      return 8 + rank * 2.5;
    }
    case 'dynamite':
      return 7;
    case 'grave_robber':
      return 5;
    case 'lunatic':
      return 3;
    case 'dreamer':
      return 2;
    default:
      return 10;
  }
}

/**
 * Value of keeping a card in hand when sloughing into an unwinnable trick while still needing wins,
 * OR danger of holding onto a card when trying to duck tricks (0 remaining tricks wanted).
 */
function estimateDangerToHoldWhenDucking(
  card: Card,
  choice: PlayCardChoice | undefined,
  trumpSuit: Suit | null,
  doppelgangerTarget: Card | null
): number {
  const { targetCard } = resolveBaseCard(card, doppelgangerTarget);
  switch (targetCard.kind) {
    case 'cthulhu':
      return 100; // Extremely dangerous to hold when trying to win 0 more tricks!
    case 'necromancer':
      return 95; // Safe to dump as a 2nd Necromancer underneath an earlier Necromancer!
    case 'unreliable_narrator':
      return 70;
    case 'puppeteer':
      return 60;
    case 'number': {
      const rank = targetCard.rank ?? 1;
      if (trumpSuit && targetCard.suit === trumpSuit) {
        return 50 + rank * 3;
      }
      return 10 + rank * 3;
    }
    case 'shoggoth':
      // Shoggoth can always be played as a Lunatic later, so low danger to hold!
      return choice?.shoggothAs === 'necromancer' ? 12 : 4;
    case 'dynamite':
      // Save Dynamite for blowing up a trick we'd otherwise win!
      return 3;
    case 'grave_robber':
      return 6;
    case 'lunatic':
      // Save Lunatics for leading or dodging suit requirements later!
      return 2;
    case 'dreamer':
      return 1;
    default:
      return 8;
  }
}

interface SimulatedBotPlay {
  card: Card;
  choice?: PlayCardChoice;
  takesLeadAndNotDynamited: boolean;
  guaranteedSafeLoser: boolean;
  voidsTrickWithDynamite: boolean;
  strength: number;
  duckDumpScore: number;
}

function buildSimulatedPlays(
  state: GameState,
  bot: PlayerState,
  trick: TrickState,
  playable: Card[]
): SimulatedBotPlay[] {
  const candidates: { card: Card; choice?: PlayCardChoice }[] = [];

  for (const card of playable) {
    const choiceType = getRequiredChoiceType(card, state.doppelgangerTarget);
    if (choiceType === 'shoggoth') {
      candidates.push({ card, choice: { shoggothAs: 'necromancer' } });
      candidates.push({ card, choice: { shoggothAs: 'lunatic' } });
    } else if (choiceType === 'suit') {
      const preferredWinSuit =
        state.trumpSuit ?? trick.leadSuit ?? pickBestSuitForHand(bot.hand);
      const preferredDuckSuit =
        SUITS.find((s) => s !== state.trumpSuit && s !== trick.leadSuit) ??
        preferredWinSuit;
      candidates.push({ card, choice: { chosenSuit: preferredWinSuit } });
      if (preferredDuckSuit !== preferredWinSuit) {
        candidates.push({ card, choice: { chosenSuit: preferredDuckSuit } });
      }
    } else {
      candidates.push({ card });
    }
  }

  return candidates.map(({ card, choice }) => {
    const effective = computeEffectiveCardProps(
      card,
      choice,
      state.doppelgangerTarget
    );
    const updatedLead = updateTrickLeadState(trick, effective);
    const simulatedCards: PlayedTrickCard[] = [
      ...trick.cards,
      {
        playerId: bot.id,
        card,
        choice,
        effective,
      },
    ];
    const outcome = evaluateTrickOutcome(
      simulatedCards,
      state.trumpSuit,
      updatedLead.leadSuit
    );

    const strengthBase = estimateCardStrength(
      card,
      state.trumpSuit,
      state.doppelgangerTarget
    );
    const strength =
      choice?.shoggothAs === 'lunatic' ? 3.5 : strengthBase;

    return {
      card,
      choice,
      takesLeadAndNotDynamited:
        !outcome.dynamited && outcome.winnerId === bot.id,
      // If another card already in the trick beats our card (wouldBeWinnerId !== bot.id),
      // our card can mathematically NEVER win this trick regardless of subsequent plays!
      guaranteedSafeLoser:
        trick.cards.length > 0 && outcome.wouldBeWinnerId !== bot.id,
      voidsTrickWithDynamite: outcome.dynamited,
      strength,
      duckDumpScore: estimateDangerToHoldWhenDucking(
        card,
        choice,
        state.trumpSuit,
        state.doppelgangerTarget
      ),
    };
  });
}

function chooseBotTrickPlay(
  state: GameState,
  bot: PlayerState,
  trick: TrickState,
  playable: Card[]
): { card: Card; choice?: PlayCardChoice } {
  const wantsMoreTricks = (bot.prediction ?? 0) > bot.tricksWon;
  const isLeading = trick.cards.length === 0;
  const isLastToPlay = trick.cards.length === state.players.length - 1;
  const sims = buildSimulatedPlays(state, bot, trick, playable);

  if (wantsMoreTricks) {
    // Cards that actually take the current trick lead (never includes a 2nd Necromancer!)
    const winningPlays = sims.filter((s) => s.takesLeadAndNotDynamited);

    if (winningPlays.length > 0) {
      // Special upset: if Cthulhu is already on the table and Dreamer wins it, slam Dreamer!
      const cthulhuInTrick = trick.cards.some(
        (c) => c.effective.kind === 'cthulhu'
      );
      if (cthulhuInTrick) {
        const dreamerWin = winningPlays.find((s) => {
          const { targetCard } = resolveBaseCard(
            s.card,
            state.doppelgangerTarget
          );
          return targetCard.kind === 'dreamer';
        });
        if (dreamerWin) return { card: dreamerWin.card, choice: dreamerWin.choice };
      }

      const sortedWinners = [...winningPlays].sort(
        (a, b) => a.strength - b.strength
      );

      // If we are last to play in the trick, win as cheaply as possible (save Necromancers!)
      if (isLastToPlay) {
        return {
          card: sortedWinners[0].card,
          choice: sortedWinners[0].choice,
        };
      }

      // Leading or mid-trick with players behind us: play our strongest real contender
      const best = sortedWinners[sortedWinners.length - 1];
      return { card: best.card, choice: best.choice };
    }

    // CANNOT WIN THIS TRICK (e.g. a Necromancer, Cthulhu, Dynamite, or higher card is already down!):
    // Never waste a Necromancer, Shoggoth, or high Trump here! Discard weakest low number card first
    // (preserving Lunatics too when a harmless low number card already loses).
    const sortedForSaving = [...sims].sort((a, b) => {
      const aIsLowNumber = a.card.kind === 'number' && a.strength < 45 ? 0 : 1;
      const bIsLowNumber = b.card.kind === 'number' && b.strength < 45 ? 0 : 1;
      if (aIsLowNumber !== bIsLowNumber) return aIsLowNumber - bIsLowNumber;
      return a.strength - b.strength;
    });

    return {
      card: sortedForSaving[0].card,
      choice: sortedForSaving[0].choice,
    };
  }

  // wantsMoreTricks === false (Bot wants 0 more tricks!)
  if (!isLeading) {
    // 1. Look for cards guaranteed NOT to take the trick (e.g. high cards or a 2nd Necromancer
    //    dumped safely underneath an earlier Necromancer or higher suit/trump card!)
    const safeLosers = sims.filter(
      (s) => s.guaranteedSafeLoser && !s.voidsTrickWithDynamite
    );
    if (safeLosers.length > 0) {
      const bestDump = [...safeLosers].sort(
        (a, b) => b.duckDumpScore - a.duckDumpScore
      )[0];
      return { card: bestDump.card, choice: bestDump.choice };
    }

    // 2. Otherwise every normal card we can play would take the lead! If we hold Dynamite, blow it up!
    const dynamiteEscape = sims.find((s) => s.voidsTrickWithDynamite);
    if (dynamiteEscape) {
      return { card: dynamiteEscape.card, choice: dynamiteEscape.choice };
    }
  }

  // 3. Leading while wanting 0 tricks (or forced to overtake without Dynamite): play weakest card
  const weakest = [...sims].sort((a, b) => a.strength - b.strength)[0];
  return { card: weakest.card, choice: weakest.choice };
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
    // Pass weakest card if trying to win tricks, or most dangerous card if trying to duck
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
      const playable = bot.hand.filter(
        (c) => canPlayCard(c, bot.hand, trick).allowed
      );
      const decision = chooseBotTrickPlay(state, bot, trick, playable);
      playCard(state, bot.id, decision.card.id, decision.choice);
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
