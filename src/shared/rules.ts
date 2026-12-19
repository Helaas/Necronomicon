import {
  Card,
  EffectiveCardProps,
  PlayCardChoice,
  PlayedTrickCard,
  SUITS,
  Suit,
  TrickState,
} from './types.js';

export function resolveBaseCard(
  card: Card,
  doppelgangerTarget: Card | null
): { targetCard: Card; copiedFromDoppelganger: boolean } {
  if (card.kind !== 'doppelganger') {
    return { targetCard: card, copiedFromDoppelganger: false };
  }
  if (
    doppelgangerTarget &&
    doppelgangerTarget.kind !== 'doppelganger' &&
    doppelgangerTarget.kind !== 'deep_one'
  ) {
    return { targetCard: doppelgangerTarget, copiedFromDoppelganger: true };
  }
  // Defensive fallback (should not occur in normal play)
  return {
    targetCard: { id: 'doppelganger-fallback', kind: 'necromancer' },
    copiedFromDoppelganger: true,
  };
}

export function getRequiredChoiceType(
  card: Card,
  doppelgangerTarget: Card | null
): 'shoggoth' | 'suit' | null {
  const { targetCard } = resolveBaseCard(card, doppelgangerTarget);
  if (targetCard.kind === 'shoggoth') return 'shoggoth';
  if (targetCard.kind === 'puppeteer' || targetCard.kind === 'unreliable_narrator') {
    return 'suit';
  }
  return null;
}

export function computeEffectiveCardProps(
  card: Card,
  choice: PlayCardChoice | undefined,
  doppelgangerTarget: Card | null
): EffectiveCardProps {
  const { targetCard, copiedFromDoppelganger } = resolveBaseCard(card, doppelgangerTarget);

  switch (targetCard.kind) {
    case 'number':
      return {
        kind: 'number',
        suit: targetCard.suit!,
        value: targetCard.rank!,
        copiedFromDoppelganger,
      };
    case 'necromancer':
      return { kind: 'necromancer', copiedFromDoppelganger };
    case 'lunatic':
      return { kind: 'lunatic', copiedFromDoppelganger };
    case 'shoggoth': {
      const mode = choice?.shoggothAs;
      if (mode !== 'necromancer' && mode !== 'lunatic') {
        throw new Error('Playing Shoggoth requires choosing Necromancer or Lunatic.');
      }
      return {
        kind: mode,
        shoggothMode: mode,
        copiedFromDoppelganger,
      };
    }
    case 'puppeteer': {
      const suit = choice?.chosenSuit;
      if (!suit || !SUITS.includes(suit)) {
        throw new Error('Playing Puppeteer requires choosing a suit.');
      }
      return {
        kind: 'puppeteer',
        suit,
        value: 7.5,
        copiedFromDoppelganger,
      };
    }
    case 'unreliable_narrator': {
      const suit = choice?.chosenSuit;
      if (!suit || !SUITS.includes(suit)) {
        throw new Error('Playing Unreliable Narrator requires choosing a suit.');
      }
      return {
        kind: 'unreliable_narrator',
        suit,
        value: 9.75,
        copiedFromDoppelganger,
      };
    }
    case 'cthulhu':
      return { kind: 'cthulhu', copiedFromDoppelganger };
    case 'dreamer':
      return { kind: 'dreamer', copiedFromDoppelganger };
    case 'dynamite':
      return { kind: 'dynamite', copiedFromDoppelganger };
    case 'grave_robber':
      return { kind: 'grave_robber', copiedFromDoppelganger };
    default:
      throw new Error(`Card ${targetCard.kind} cannot be played into a trick.`);
  }
}

export function canPlayCard(
  card: Card,
  hand: Card[],
  trick: Pick<TrickState, 'cards' | 'leadSuit' | 'suitLockedFree'> | null
): { allowed: boolean; reason?: string } {
  if (card.kind === 'deep_one') {
    return {
      allowed: false,
      reason: 'Deep One is exchanged before predictions, never played into a trick.',
    };
  }

  // Necromancers, Lunatics, and all Special Cards do not belong to any suit and can always be played
  if (card.kind !== 'number') {
    return { allowed: true };
  }

  if (!trick || trick.cards.length === 0 || trick.suitLockedFree || trick.leadSuit === null) {
    return { allowed: true };
  }

  if (card.suit === trick.leadSuit) {
    return { allowed: true };
  }

  const hasLeadSuitNumberCard = hand.some(
    (c) => c.kind === 'number' && c.suit === trick.leadSuit
  );

  if (hasLeadSuitNumberCard) {
    return {
      allowed: false,
      reason: `You must follow the lead suit (${trick.leadSuit.toUpperCase()}).`,
    };
  }

  return { allowed: true };
}

export function updateTrickLeadState(
  trick: Pick<TrickState, 'leadSuit' | 'suitLockedFree'>,
  effective: EffectiveCardProps
): { leadSuit: Suit | null; suitLockedFree: boolean } {
  if (trick.suitLockedFree) {
    return { leadSuit: trick.leadSuit, suitLockedFree: true };
  }

  // Once a Necromancer (including Shoggoth as Necromancer / Doppelgänger copying one)
  // or Cthulhu is played at any point in the trick, subsequent players no longer have to follow suit.
  if (effective.kind === 'necromancer' || effective.kind === 'cthulhu') {
    return { leadSuit: trick.leadSuit, suitLockedFree: true };
  }

  if (trick.leadSuit !== null) {
    return { leadSuit: trick.leadSuit, suitLockedFree: false };
  }

  if (effective.suit) {
    return { leadSuit: effective.suit, suitLockedFree: false };
  }

  // Lunatic, Dreamer, Dynamite, Grave Robber leave lead suit open for the next player
  return { leadSuit: null, suitLockedFree: false };
}

export function evaluateTrickOutcome(
  cards: PlayedTrickCard[],
  trumpSuit: Suit | null,
  leadSuit: Suit | null
): { wouldBeWinnerId: string; winnerId: string | null; dynamited: boolean } {
  if (cards.length === 0) {
    throw new Error('Cannot evaluate an empty trick.');
  }

  const activeCards = cards.filter((c) => !c.swappedInByGraveRobber);
  const pool = activeCards.length > 0 ? activeCards : cards;

  const dynamited = pool.some((c) => c.effective.kind === 'dynamite');
  const nonDynamite = pool.filter((c) => c.effective.kind !== 'dynamite');
  const candidates = nonDynamite.length > 0 ? nonDynamite : pool;

  const hasCthulhu = candidates.some((c) => c.effective.kind === 'cthulhu');
  const hasDreamer = candidates.some((c) => c.effective.kind === 'dreamer');

  let wouldBeWinner: PlayedTrickCard | undefined;

  // 1. Dreamer + Cthulhu in same trick -> Dreamer wins!
  if (hasCthulhu && hasDreamer) {
    wouldBeWinner = candidates.find((c) => c.effective.kind === 'dreamer');
  }

  // 2. Otherwise Cthulhu beats everything
  if (!wouldBeWinner && hasCthulhu) {
    wouldBeWinner = candidates.find((c) => c.effective.kind === 'cthulhu');
  }

  // 3. First Necromancer played wins
  if (!wouldBeWinner) {
    wouldBeWinner = candidates.find((c) => c.effective.kind === 'necromancer');
  }

  // 4. Highest card in trump suit
  if (!wouldBeWinner && trumpSuit !== null) {
    for (const entry of candidates) {
      if (entry.effective.suit === trumpSuit && entry.effective.value !== undefined) {
        if (!wouldBeWinner || entry.effective.value > (wouldBeWinner.effective.value ?? -1)) {
          wouldBeWinner = entry;
        }
      }
    }
  }

  // 5. Highest card in lead suit
  if (!wouldBeWinner && leadSuit !== null) {
    for (const entry of candidates) {
      if (entry.effective.suit === leadSuit && entry.effective.value !== undefined) {
        if (!wouldBeWinner || entry.effective.value > (wouldBeWinner.effective.value ?? -1)) {
          wouldBeWinner = entry;
        }
      }
    }
  }

  // 6. First Lunatic played
  if (!wouldBeWinner) {
    wouldBeWinner = candidates.find((c) => c.effective.kind === 'lunatic');
  }

  // 7. First Dreamer played (lower than Lunatic)
  if (!wouldBeWinner) {
    wouldBeWinner = candidates.find((c) => c.effective.kind === 'dreamer');
  }

  // 8. Grave Robber (lowest of all) or fallback to first candidate
  if (!wouldBeWinner) {
    wouldBeWinner =
      candidates.find((c) => c.effective.kind === 'grave_robber') ?? candidates[0];
  }

  return {
    wouldBeWinnerId: wouldBeWinner.playerId,
    winnerId: dynamited ? null : wouldBeWinner.playerId,
    dynamited,
  };
}

export function determineRevealedTrumpAction(
  revealedCard: Card
):
  | { outcome: 'suit'; suit: Suit }
  | { outcome: 'dealer_chooses' }
  | { outcome: 'no_trump' } {
  switch (revealedCard.kind) {
    case 'number':
      return { outcome: 'suit', suit: revealedCard.suit! };
    case 'necromancer':
    case 'shoggoth':
    case 'cthulhu':
    case 'deep_one':
    case 'puppeteer':
    case 'unreliable_narrator':
    case 'doppelganger':
      return { outcome: 'dealer_chooses' };
    case 'lunatic':
    case 'dreamer':
    case 'dynamite':
    case 'grave_robber':
      return { outcome: 'no_trump' };
  }
}

export function getForbiddenPrediction(
  roundTricks: number,
  existingPredictions: (number | null)[],
  isLastPredictor: boolean,
  enforceRestriction: boolean
): number | null {
  if (!enforceRestriction || !isLastPredictor) {
    return null;
  }
  const currentSum = existingPredictions.reduce<number>(
    (acc, val) => acc + (val ?? 0),
    0
  );
  const forbidden = roundTricks - currentSum;
  if (forbidden >= 0 && forbidden <= roundTricks) {
    return forbidden;
  }
  return null;
}

export function calculateRoundScoreDelta(prediction: number, tricksWon: number): number {
  if (prediction === tricksWon) {
    return 20 + tricksWon * 10;
  }
  return -10 * Math.abs(tricksWon - prediction);
}
