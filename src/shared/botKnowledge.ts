import { buildDeck } from './cards.js';
import { updateTrickLeadState } from './rules.js';
import { Card, GameState, PlayedTrickCard, Suit, TrickState } from './types.js';

/** What a bot may know about another player: only what everybody at the table can see. */
export interface OpponentObservation {
  id: string;
  seatIndex: number;
  score: number;
  handCount: number;
  prediction: number | null;
  tricksWon: number;
  /** Tricks still wanted (negative when over the bid); null while the player has not bid yet */
  need: number | null;
  /** Suits this player has shown to hold no number cards of */
  voidSuits: ReadonlySet<Suit>;
}

/**
 * Everything a bot bases its decisions on: public table information plus its own hand.
 * Decision code receives this object instead of the GameState, so it cannot look at hidden cards.
 */
export interface BotObservation {
  selfId: string;
  round: number;
  trumpSuit: Suit | null;
  doppelgangerTarget: Card | null;
  hand: Card[];
  prediction: number | null;
  tricksWon: number;
  /** The trick being played or resolved, if any */
  trick: TrickState | null;
  /** Other players in turn order, starting at this bot's left */
  opponents: OpponentObservation[];
  /** Cards this bot cannot place: they are in an opponent's hand or still in the deck */
  unseen: Card[];
  /** Share of the unseen cards that is actually held by opponents (0..1) */
  inPlayShare: number;
  /** Turns before this bot in the next trick when it is known who leads it (0 = this bot leads) */
  seatsBeforeFirstTrick: number;
}

/**
 * Replays the visible tricks to find out which suits each player no longer holds. A player who does
 * not follow a led suit with a number card has none of it, until they receive a new card.
 */
function deduceVoidSuits(
  tricks: TrickState[],
  completedCount: number
): Map<string, Set<Suit>> {
  const voids = new Map<string, Set<Suit>>();

  tricks.forEach((trick, index) => {
    let lead: Pick<TrickState, 'leadSuit' | 'suitLockedFree'> = {
      leadSuit: null,
      suitLockedFree: false,
    };
    for (const played of trick.cards) {
      const { effective } = played;
      const isNumberCard = effective.kind === 'number' && !effective.copiedFromDoppelganger;
      if (isNumberCard && lead.leadSuit && !lead.suitLockedFree && effective.suit !== lead.leadSuit) {
        const known = voids.get(played.playerId) ?? new Set<Suit>();
        known.add(lead.leadSuit);
        voids.set(played.playerId, known);
      }
      lead = updateTrickLeadState(lead, effective);
    }

    if (index >= completedCount) return;

    // Puppeteer: everybody received an unknown card. Grave Robber: that player took a card.
    if (trick.cards.some((c) => c.effective.kind === 'puppeteer')) {
      voids.clear();
    }
    for (const played of trick.cards) {
      if (played.effective.kind === 'grave_robber') {
        voids.delete(played.playerId);
      }
    }
  });

  return voids;
}

function collectSeenCardIds(state: GameState, ownHand: Card[], tricks: TrickState[]): Set<string> {
  const seen = new Set<string>(ownHand.map((c) => c.id));
  for (const trick of tricks) {
    for (const played of trick.cards as PlayedTrickCard[]) {
      seen.add(played.card.id);
    }
  }
  if (state.trumpCardOnDeck) {
    seen.add(state.trumpCardOnDeck.id);
  }
  return seen;
}

export function buildBotObservation(state: GameState, botId: string): BotObservation {
  const bot = state.players.find((p) => p.id === botId);
  if (!bot) {
    throw new Error('Unknown bot.');
  }

  const current = state.currentTrick;
  const completed = state.roundTricks;
  const currentIsCompleted =
    current !== null && completed.some((t) => t.trickNumber === current.trickNumber);
  const trick = currentIsCompleted ? null : current;
  const tricks = trick ? [...completed, trick] : completed;

  const voids = deduceVoidSuits(tricks, completed.length);
  const seen = collectSeenCardIds(state, bot.hand, tricks);
  const predictionStarted = state.phase !== 'choosing_trump' && state.phase !== 'deep_one_trigger';
  const unseen = buildDeck(state.players.length, state.settings.specialCards).filter(
    // The Deep One is always swapped out of a hand before bidding starts, so nobody can play it
    (c) => !seen.has(c.id) && !(predictionStarted && c.kind === 'deep_one')
  );

  const playerCount = state.players.length;
  const opponents: OpponentObservation[] = [];
  for (let offset = 1; offset < playerCount; offset++) {
    const p = state.players[(bot.seatIndex + offset) % playerCount];
    opponents.push({
      id: p.id,
      seatIndex: p.seatIndex,
      score: p.score,
      handCount: p.hand.length,
      prediction: p.prediction,
      tricksWon: p.tricksWon,
      need: p.prediction === null ? null : p.prediction - p.tricksWon,
      voidSuits: voids.get(p.id) ?? new Set<Suit>(),
    });
  }

  const heldByOpponents = opponents.reduce((sum, o) => sum + o.handCount, 0);
  const firstLeaderSeat = (state.dealerIndex + 1) % playerCount;

  return {
    selfId: bot.id,
    round: state.round,
    trumpSuit: state.trumpSuit,
    doppelgangerTarget: state.doppelgangerTarget,
    hand: [...bot.hand],
    prediction: bot.prediction,
    tricksWon: bot.tricksWon,
    trick,
    opponents,
    unseen,
    inPlayShare: unseen.length === 0 ? 0 : Math.min(1, heldByOpponents / unseen.length),
    seatsBeforeFirstTrick: (bot.seatIndex - firstLeaderSeat + playerCount) % playerCount,
  };
}
