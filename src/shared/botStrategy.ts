import type { BotObservation, OpponentObservation } from './botKnowledge.js';
import {
  calculateRoundScoreDelta,
  canPlayCard,
  computeEffectiveCardProps,
  evaluateTrickOutcome,
  getForbiddenPrediction,
  getRequiredChoiceType,
  resolveBaseCard,
  updateTrickLeadState,
} from './rules.js';
import {
  Card,
  EffectiveCardProps,
  PlayCardChoice,
  PlayedTrickCard,
  SUITS,
  Suit,
  TrickState,
} from './types.js';

/**
 * Constants of the win-chance model, calibrated with `npm run sim:bots`.
 * "Keen" players still want tricks, "sated" players do not.
 */
export const TUNING = {
  /** How quickly a player's remaining need turns into wanting any given future trick */
  keenness: 0.45,
  /** Chance that a player spends a Necromancer-like card on one particular trick */
  necroKeen: 0.22,
  necroSated: 0.027,
  /** Same for Puppeteer / Unreliable Narrator */
  flexKeen: 0.31,
  flexSated: 0.049,
  /** Beating the trick with a higher card of the led suit */
  overKeen: 0.86,
  /** Beating the trick with a trump (or any card when nobody has to follow suit) */
  ruffKeen: 0.78,
  ruffSated: 0.31,
  /** Share of later tricks this bot expects to lead */
  leadShare: 0.22,
  /** Chance that another player leads a given plain suit while this bot holds it */
  suitLed: 0.52,
  /** How much safer a trump is when it ruffs instead of leading */
  ruffRisk: 0.87,
  /** How much choosing the right moment helps to win / to lose with a card */
  timingWinTrump: 0.6,
  timingLoseTrump: 0.57,
  timingWinPlain: 0.057,
  timingLosePlain: 0.79,
  timingLoseNecro: 2.1,
  /** The same for plain suits in a round without trumps, where nothing can be ruffed */
  suitLedNoTrump: 0.45,
  timingWinNoTrump: 0.22,
  timingLoseNoTrump: 2.3,
  /** How fast leading a suit again and again drains it from the other hands */
  drain: 0.27,
};

export type StrategyTuning = typeof TUNING;

/** What a card does in a trick once Doppelgänger is resolved */
type CardRole =
  | { kind: 'cthulhu' | 'necromancer' | 'shoggoth' | 'dreamer' | 'dynamite' | 'low' }
  | { kind: 'number'; suit: Suit; value: number }
  | { kind: 'flex'; value: number; narrator: boolean };

interface UnseenSummary {
  total: number;
  cthulhu: number;
  necromancers: number;
  dreamers: number;
  dynamites: number;
  /** Cards that practically never win a trick */
  lows: number;
  /** Puppeteer / Unreliable Narrator values (their player picks the suit) */
  flexValues: number[];
  ranks: Record<Suit, number[]>;
}

interface RivalModel {
  cards: number;
  /** 0 = wants no more tricks, 1 = wants this trick badly */
  want: number;
  voidSuits: ReadonlySet<Suit>;
}

interface LeadState {
  leadSuit: Suit | null;
  suitLockedFree: boolean;
}

/** Chance that a card takes a trick when the bot tries to win (hi) or to lose (lo) with it */
interface CardOutlook {
  hi: number;
  lo: number;
  narrator: boolean;
}

function roleOf(card: Card, doppelgangerTarget: Card | null): CardRole {
  const { targetCard } = resolveBaseCard(card, doppelgangerTarget);
  switch (targetCard.kind) {
    case 'number':
      return { kind: 'number', suit: targetCard.suit!, value: targetCard.rank! };
    case 'cthulhu':
    case 'necromancer':
    case 'shoggoth':
    case 'dreamer':
    case 'dynamite':
      return { kind: targetCard.kind };
    case 'puppeteer':
    case 'unreliable_narrator': {
      const { value } = computeEffectiveCardProps(
        targetCard,
        { chosenSuit: SUITS[0] },
        doppelgangerTarget
      );
      return {
        kind: 'flex',
        value: value!,
        narrator: targetCard.kind === 'unreliable_narrator',
      };
    }
    default:
      return { kind: 'low' };
  }
}

function summarizeUnseen(obs: BotObservation): UnseenSummary {
  const summary: UnseenSummary = {
    total: obs.unseen.length,
    cthulhu: 0,
    necromancers: 0,
    dreamers: 0,
    dynamites: 0,
    lows: 0,
    flexValues: [],
    ranks: { red: [], blue: [], green: [], yellow: [] },
  };
  for (const card of obs.unseen) {
    const role = roleOf(card, obs.doppelgangerTarget);
    switch (role.kind) {
      case 'number':
        summary.ranks[role.suit].push(role.value);
        break;
      case 'flex':
        summary.flexValues.push(role.value);
        break;
      case 'cthulhu':
        summary.cthulhu += 1;
        break;
      case 'necromancer':
      case 'shoggoth':
        summary.necromancers += 1;
        break;
      case 'dynamite':
        summary.dynamites += 1;
        break;
      case 'dreamer':
        summary.dreamers += 1;
        summary.lows += 1;
        break;
      case 'low':
        summary.lows += 1;
        break;
    }
  }
  return summary;
}

function countAbove(values: number[], threshold: number): number {
  let count = 0;
  for (const v of values) {
    if (v > threshold) count += 1;
  }
  return count;
}

function countHigherOwn(card: Card, hand: Card[]): number {
  if (card.kind !== 'number') return 0;
  let count = 0;
  for (const c of hand) {
    if (c.kind === 'number' && c.suit === card.suit && c.rank! > card.rank!) count += 1;
  }
  return count;
}

/** Chance that a rival beats the card currently winning the trick, given what they may hold. */
function beatChance(
  unseen: UnseenSummary,
  rival: RivalModel,
  winning: EffectiveCardProps,
  lead: LeadState,
  trumpSuit: Suit | null,
  /** Part of the winning card's suit the rivals still hold by the time it is played (0..1) */
  suitLeft = 1
): number {
  if (rival.cards <= 0 || unseen.total <= 0) return 0;
  const share = Math.min(1, rival.cards / unseen.total);
  const holdsAny = (count: number) => 1 - (1 - share) ** count;
  // The last card in a hand is played whether its owner likes it or not
  const forced = 1 / rival.cards;
  const willing = (keen: number, sated: number) =>
    forced + (1 - forced) * (rival.want * keen + (1 - rival.want) * sated);

  switch (winning.kind) {
    case 'cthulhu':
      return holdsAny(unseen.dreamers) * willing(0.95, 0.02);
    case 'necromancer':
      return holdsAny(unseen.cthulhu) * willing(TUNING.flexKeen, TUNING.necroSated);
    case 'number':
    case 'puppeteer':
    case 'unreliable_narrator':
      break;
    default:
      // A lone Lunatic, Dreamer or Grave Robber loses to nearly everything
      return 1 - holdsAny(unseen.lows) * (rival.cards === 1 ? 1 : 0.25 + 0.5 * (1 - rival.want));
  }

  const suit = winning.suit!;
  const value = winning.value!;
  const winnerIsTrump = suit === trumpSuit;
  const higherInSuit = countAbove(unseen.ranks[suit], value) * suitLeft;
  const lowerInSuit = unseen.ranks[suit].length * suitLeft - higherInSuit;
  const trumps = trumpSuit && !winnerIsTrump ? unseen.ranks[trumpSuit].length : 0;
  const flexBeaters =
    trumpSuit && !winnerIsTrump
      ? unseen.flexValues.length
      : countAbove(unseen.flexValues, value);

  let survives = 1;
  survives *=
    1 -
    holdsAny(unseen.necromancers + unseen.cthulhu) * willing(TUNING.necroKeen, TUNING.necroSated);
  survives *= 1 - holdsAny(flexBeaters) * willing(TUNING.flexKeen, TUNING.flexSated);

  const mustFollow = lead.leadSuit !== null && !lead.suitLockedFree ? lead.leadSuit : null;
  if (mustFollow === null) {
    const beaters = (rival.voidSuits.has(suit) ? 0 : higherInSuit) + trumps;
    survives *= 1 - holdsAny(beaters) * willing(TUNING.ruffKeen, TUNING.ruffSated);
    return 1 - survives;
  }

  const knownVoid = rival.voidSuits.has(mustFollow);
  const mustFollowLeft = unseen.ranks[mustFollow].length * (mustFollow === suit ? suitLeft : 1);
  const voidChance = knownVoid ? 1 : (1 - share) ** mustFollowLeft;

  if (suit === mustFollow) {
    if (!knownVoid) {
      const hasHigher = holdsAny(higherInSuit);
      const onlyHigher = hasHigher * (1 - share) ** lowerInSuit;
      const over =
        rival.want * hasHigher * (forced + (1 - forced) * TUNING.overKeen) +
        (1 - rival.want) * onlyHigher;
      survives *= 1 - over;
    }
    survives *= 1 - voidChance * holdsAny(trumps) * willing(TUNING.ruffKeen, TUNING.ruffSated);
  } else {
    // The trick is held by a trump over another led suit: only void players can go higher
    const overRuffers = rival.voidSuits.has(suit) ? 0 : higherInSuit;
    survives *=
      1 - voidChance * holdsAny(overRuffers) * willing(TUNING.ruffKeen, TUNING.ruffSated);
  }
  return 1 - survives;
}

/**
 * Scores every decision of a bot with one question: how many points is the resulting position worth?
 *
 * Built once per decision from a BotObservation, so it only ever uses public information.
 */
export class BotEvaluator {
  private readonly unseen: UnseenSummary;
  private readonly futureRivals: RivalModel[];
  private readonly outlookCache = new Map<string, CardOutlook>();

  constructor(private readonly obs: BotObservation) {
    this.unseen = summarizeUnseen(obs);
    this.futureRivals = obs.opponents.map((o) => ({
      cards: o.handCount,
      want: this.futureWant(o),
      voidSuits: o.voidSuits,
    }));
  }

  /** How likely a player is to fight for an average future trick */
  private futureWant(opponent: OpponentObservation): number {
    const tricks = Math.max(1, opponent.handCount);
    const need = opponent.need ?? this.expectedBidOfOthers();
    const ratio = Math.max(0, Math.min(1, need / tricks));
    return 1 - (1 - ratio) ** TUNING.keenness;
  }

  /** Tricks a player who has not bid yet will probably go for, given the bids so far */
  private expectedBidOfOthers(): number {
    const { opponents, round } = this.obs;
    const bids = opponents.flatMap((o) => (o.prediction === null ? [] : [o.prediction]));
    const fair = round / (opponents.length + 1);
    const open = opponents.length + 1 - bids.length;
    const left = Math.max(0, round - bids.reduce((a, b) => a + b, 0)) / open;
    return (fair + left) / 2;
  }

  // --- Win chances -------------------------------------------------------------------------------

  /** Chance that a card leading a fresh trick holds against every opponent */
  private leadWinChance(effective: EffectiveCardProps, cardsLeft: number, suitLeft = 1): number {
    const lead = updateTrickLeadState({ leadSuit: null, suitLockedFree: false }, effective);
    let chance = 1;
    for (const rival of this.futureRivals) {
      chance *=
        1 -
        beatChance(
          this.unseen,
          { ...rival, cards: cardsLeft },
          effective,
          lead,
          this.obs.trumpSuit,
          suitLeft
        );
    }
    return chance * (1 - this.dynamiteChance(this.obs.opponents.length, cardsLeft));
  }

  /** Chance that one of the given number of rivals blows a trick up */
  private dynamiteChance(rivals: number, cardsLeft: number): number {
    if (this.unseen.dynamites === 0 || this.unseen.total === 0 || cardsLeft <= 0) return 0;
    const inPlay = Math.min(1, (rivals * cardsLeft) / this.unseen.total);
    return Math.min(1, (this.unseen.dynamites * inPlay) / cardsLeft);
  }

  /** Chance that a rival already put a Necromancer (or better) down before the bot's turn */
  private earlierNecromancerChance(cardsLeft: number): number {
    if (this.unseen.total === 0 || cardsLeft <= 0) return 0;
    const earlierRivals = this.obs.opponents.length / 2;
    const held = Math.min(1, (earlierRivals * cardsLeft) / this.unseen.total);
    const perCard = held / cardsLeft;
    return 1 - (1 - perCard) ** (this.unseen.necromancers + this.unseen.cthulhu);
  }

  /**
   * Outlook of a card for the tricks still to come.
   * `cardsLeft` is the number of cards the bot holds then; `leads` whether it leads the next trick;
   * `higherOwn` how many higher cards of the same suit it can lead first.
   */
  private outlook(card: Card, cardsLeft: number, leads: boolean, higherOwn = 0): CardOutlook {
    const key = `${card.id}|${cardsLeft}|${leads ? 1 : 0}|${higherOwn}`;
    const cached = this.outlookCache.get(key);
    if (cached) return cached;
    const role = roleOf(card, this.obs.doppelgangerTarget);
    const result = this.computeOutlook(role, cardsLeft, leads, higherOwn);
    this.outlookCache.set(key, result);
    return result;
  }

  /** Part of a suit still held by the rivals after the bot led it the given number of times */
  private suitLeftAfter(suit: Suit, rounds: number): number {
    const held = this.unseen.ranks[suit].length * this.obs.inPlayShare;
    if (held <= 0) return 0;
    return Math.max(0, 1 - (rounds * this.obs.opponents.length * TUNING.drain) / held);
  }

  private computeOutlook(
    role: CardRole,
    cardsLeft: number,
    leads: boolean,
    higherOwn: number
  ): CardOutlook {
    const { trumpSuit } = this.obs;
    // 0 with a single card left (no choice of moment), towards 1 with a full hand
    const freedom = 1 - 1 / cardsLeft;
    const leadShare = (leads ? 1 / cardsLeft : 0) + freedom * TUNING.leadShare;
    const onWin = (chance: number, timing: number) => chance ** (1 / (1 + timing * freedom));
    const onLose = (chance: number, timing: number) => chance ** (1 + timing * freedom);

    const trumpOutlook = (value: number, suitLeft = 1): number => {
      const led = this.leadWinChance(
        { kind: 'number', suit: trumpSuit!, value },
        cardsLeft,
        suitLeft
      );
      const ruffed = 1 - (1 - led) * TUNING.ruffRisk;
      return leadShare * led + (1 - leadShare) * ruffed;
    };
    const plainOutlook = (suit: Suit, value: number, suitLeft = 1): number => {
      const led = this.leadWinChance({ kind: 'number', suit, value }, cardsLeft, suitLeft);
      const suitLedLater = trumpSuit ? TUNING.suitLed : TUNING.suitLedNoTrump;
      const suitLed = 0.25 + (suitLedLater - 0.25) * freedom;
      return led * (leadShare + (1 - leadShare) * suitLed);
    };

    switch (role.kind) {
      case 'cthulhu': {
        const chance = this.leadWinChance({ kind: 'cthulhu' }, cardsLeft);
        return { hi: chance, lo: chance, narrator: false };
      }
      case 'necromancer':
      case 'shoggoth': {
        const led = this.leadWinChance({ kind: 'necromancer' }, cardsLeft);
        const covered = this.earlierNecromancerChance(cardsLeft);
        const chance = led * (leadShare + (1 - leadShare) * (1 - covered));
        return {
          hi: onWin(chance, 1),
          lo: role.kind === 'shoggoth' ? 0.02 : onLose(chance, TUNING.timingLoseNecro),
          narrator: false,
        };
      }
      case 'flex': {
        const chance = trumpSuit
          ? trumpOutlook(role.value)
          : this.leadWinChance({ kind: 'number', suit: SUITS[0], value: role.value }, cardsLeft);
        return {
          hi: onWin(chance, TUNING.timingWinTrump),
          lo: leadShare * 0.2 * chance,
          narrator: role.narrator,
        };
      }
      case 'number': {
        const suitLeft = this.suitLeftAfter(role.suit, higherOwn);
        const isTrump = role.suit === trumpSuit;
        const chanceOf = isTrump
          ? (left: number) => trumpOutlook(role.value, left)
          : (left: number) => plainOutlook(role.suit, role.value, left);
        const [timingWin, timingLose] = isTrump
          ? [TUNING.timingWinTrump, TUNING.timingLoseTrump]
          : trumpSuit
            ? [TUNING.timingWinPlain, TUNING.timingLosePlain]
            : [TUNING.timingWinNoTrump, TUNING.timingLoseNoTrump];
        const early = chanceOf(1);
        const late = higherOwn > 0 ? chanceOf(suitLeft) : early;
        return {
          hi: onWin(Math.max(early, late), timingWin),
          lo: onLose(Math.min(early, late), timingLose),
          narrator: false,
        };
      }
      case 'dreamer': {
        const cthulhuHeld = this.unseen.cthulhu * this.obs.inPlayShare;
        return { hi: cthulhuHeld * 0.6, lo: cthulhuHeld / cardsLeft, narrator: false };
      }
      case 'dynamite':
        return { hi: 0, lo: 0, narrator: false };
      case 'low':
        return { hi: 0.04, lo: 0.01, narrator: false };
    }
  }

  // --- Position value ----------------------------------------------------------------------------

  private outlooksFor(cards: Card[], leads: boolean): CardOutlook[] {
    return cards.map((c) => this.outlook(c, cards.length, leads, countHigherOwn(c, cards)));
  }

  /**
   * Expected round score when holding these cards. Walks through the cards and decides at each one
   * whether to try for the trick or to duck it, so a hand that can go either way is worth more.
   */
  private valueOfOutlooks(outlooks: CardOutlook[], prediction: number, tricksWon: number): number {
    const narratorIdx = outlooks.findIndex((o) => o.narrator);
    if (narratorIdx !== -1) {
      const card = outlooks[narratorIdx];
      const rest = outlooks.filter((_, i) => i !== narratorIdx);
      const lost = this.valueOfOutlooks(rest, prediction, tricksWon);
      const won = this.bestNarratorValue(prediction, (p) =>
        this.valueOfOutlooks(rest, p, tricksWon + 1)
      );
      return Math.max(
        card.hi * won + (1 - card.hi) * lost,
        card.lo * won + (1 - card.lo) * lost
      );
    }

    // Cards the bot controls best come last, when it knows what it still needs
    const ordered = [...outlooks].sort((a, b) => a.hi - a.lo - (b.hi - b.lo));
    const n = ordered.length;
    const values = new Float64Array(n + 1);
    for (let extra = 0; extra <= n; extra++) {
      values[extra] = calculateRoundScoreDelta(prediction, tricksWon + extra);
    }
    for (let i = n - 1; i >= 0; i--) {
      const { hi, lo } = ordered[i];
      for (let extra = 0; extra <= i; extra++) {
        const win = values[extra + 1];
        const lose = values[extra];
        values[extra] = Math.max(hi * win + (1 - hi) * lose, lo * win + (1 - lo) * lose);
      }
    }
    return values[0];
  }

  /** Value after changing the bid by +1 or -1, whichever is legal and better */
  private bestNarratorValue(prediction: number, valueOf: (prediction: number) => number): number {
    let best = -Infinity;
    for (const bid of [prediction - 1, prediction + 1]) {
      if (bid >= 0 && bid <= this.obs.round) {
        best = Math.max(best, valueOf(bid));
      }
    }
    return best;
  }

  private valueOfHand(
    cards: Card[],
    prediction: number,
    tricksWon: number,
    leads: boolean
  ): number {
    return this.valueOfOutlooks(this.outlooksFor(cards, leads), prediction, tricksWon);
  }

  /** Outlook of an unknown card, as received from a Puppeteer pass */
  private unknownCardOutlook(cardsLeft: number, leads: boolean): CardOutlook {
    const sample = this.obs.unseen;
    if (sample.length === 0) return { hi: 0, lo: 0, narrator: false };
    let hi = 0;
    let lo = 0;
    for (const card of sample) {
      const o = this.outlook(card, cardsLeft, leads);
      hi += o.hi;
      lo += o.lo;
    }
    return { hi: hi / sample.length, lo: lo / sample.length, narrator: false };
  }

  private valueAfterPassing(
    cards: Card[],
    passed: Card,
    prediction: number,
    tricksWon: number,
    leads: boolean
  ): number {
    const kept = cards.filter((c) => c.id !== passed.id);
    const outlooks = kept.map((c) =>
      this.outlook(c, cards.length, leads, countHigherOwn(c, kept))
    );
    outlooks.push(this.unknownCardOutlook(cards.length, leads));
    return this.valueOfOutlooks(outlooks, prediction, tricksWon);
  }

  // --- Decisions ---------------------------------------------------------------------------------

  /** Every legal bid with its expected round score */
  scoreBids(enforceRestriction: boolean): ScoredBid[] {
    const { hand, round, opponents, seatsBeforeFirstTrick } = this.obs;
    const bids = opponents.map((o) => o.prediction);
    const forbidden = getForbiddenPrediction(
      round,
      [...bids, null],
      bids.every((b) => b !== null),
      enforceRestriction
    );
    const outlooks = this.outlooksFor(hand, seatsBeforeFirstTrick === 0);
    const scored: ScoredBid[] = [];
    for (let bid = 0; bid <= round; bid++) {
      if (bid === forbidden) continue;
      scored.push({ bid, value: this.valueOfOutlooks(outlooks, bid, 0) });
    }
    return scored;
  }

  /** Every legal play (card and choice) in the current trick with its expected round score */
  scorePlays(): ScoredPlay[] {
    const trick = this.obs.trick;
    if (!trick) {
      throw new Error('There is no trick to play into.');
    }
    const plays: ScoredPlay[] = [];
    for (const card of this.obs.hand) {
      if (!canPlayCard(card, this.obs.hand, trick).allowed) continue;
      for (const choice of this.choicesFor(card)) {
        plays.push(this.scorePlay(trick, card, choice));
      }
    }
    return plays;
  }

  private choicesFor(card: Card): (PlayCardChoice | undefined)[] {
    switch (getRequiredChoiceType(card, this.obs.doppelgangerTarget)) {
      case 'shoggoth':
        return [{ shoggothAs: 'necromancer' }, { shoggothAs: 'lunatic' }];
      case 'suit':
        return SUITS.map((chosenSuit) => ({ chosenSuit }));
      default:
        return [undefined];
    }
  }

  private scorePlay(trick: TrickState, card: Card, choice?: PlayCardChoice): ScoredPlay {
    const { obs } = this;
    const effective = computeEffectiveCardProps(card, choice, obs.doppelgangerTarget);
    const lead = updateTrickLeadState(trick, effective);
    const cards: PlayedTrickCard[] = [
      ...trick.cards,
      { playerId: obs.selfId, card, choice, effective },
    ];
    const outcome = evaluateTrickOutcome(cards, obs.trumpSuit, lead.leadSuit);
    const rivals = obs.opponents.slice(0, obs.opponents.length - trick.cards.length);
    const leadsTrick = outcome.wouldBeWinnerId === obs.selfId && effective.kind !== 'dynamite';

    // Chance to end up as the (would-be) winner of this trick
    let takes = 0;
    if (leadsTrick) {
      takes = 1;
      for (const o of rivals) {
        takes *= 1 - beatChance(this.unseen, this.currentRival(o), effective, lead, obs.trumpSuit);
      }
    } else if (effective.kind === 'dreamer' && this.unseen.cthulhu > 0) {
      for (const o of rivals) {
        const holds = Math.min(1, o.handCount / this.unseen.total) * this.unseen.cthulhu;
        takes += holds * Math.max(1 / Math.max(1, o.handCount), TUNING.necroKeen * 0.5);
      }
      takes = Math.min(1, takes);
    }

    const cardsLeft = obs.hand.length;
    const blownUp = outcome.dynamited ? 1 : this.dynamiteChance(rivals.length, cardsLeft);
    const rest = obs.hand.filter((c) => c.id !== card.id);
    const after = (prediction: number, tricksWon: number, leads: boolean) =>
      this.valueAfterTrick(rest, cards, effective, prediction, tricksWon, leads);

    const prediction = obs.prediction ?? 0;
    const narrators = cards.filter((c) => c.effective.kind === 'unreliable_narrator').length;
    const taken = (tricksWon: number) =>
      this.applyNarrators(narrators, prediction, (p) => after(p, tricksWon, true));

    let value = 0;
    if (takes > 0) {
      if (blownUp < 1) value += takes * (1 - blownUp) * taken(obs.tricksWon + 1);
      if (blownUp > 0) value += takes * blownUp * taken(obs.tricksWon);
    }
    if (takes < 1) {
      value += (1 - takes) * after(prediction, obs.tricksWon, false);
    }

    return {
      card,
      choice,
      effective,
      value,
      winChance: takes * (1 - blownUp),
      winnerBefore:
        trick.cards.length === 0
          ? null
          : evaluateTrickOutcome(trick.cards, obs.trumpSuit, trick.leadSuit).wouldBeWinnerId,
      winnerAfter: outcome.wouldBeWinnerId,
      offSuit:
        effective.suit !== undefined &&
        effective.suit !== obs.trumpSuit &&
        effective.suit !== trick.leadSuit,
    };
  }

  private currentRival(o: OpponentObservation): RivalModel {
    const need = o.need ?? 0;
    return { cards: o.handCount, want: need > 0 ? 1 : 0, voidSuits: o.voidSuits };
  }

  private applyNarrators(
    count: number,
    prediction: number,
    valueOf: (prediction: number) => number
  ): number {
    if (count === 0) return valueOf(prediction);
    return this.bestNarratorValue(prediction, (p) => this.applyNarrators(count - 1, p, valueOf));
  }

  /** Value once the trick is over, including the card changes of Puppeteer and Grave Robber */
  private valueAfterTrick(
    hand: Card[],
    trickCards: PlayedTrickCard[],
    played: EffectiveCardProps,
    prediction: number,
    tricksWon: number,
    leads: boolean
  ): number {
    if (hand.length === 0) {
      return calculateRoundScoreDelta(prediction, tricksWon);
    }
    let best = this.valueOfHand(hand, prediction, tricksWon, leads);
    if (trickCards.some((c) => c.effective.kind === 'puppeteer')) {
      best = -Infinity;
      for (const card of hand) {
        best = Math.max(
          best,
          this.valueAfterPassing(hand, card, prediction, tricksWon, leads)
        );
      }
    }
    if (played.kind === 'grave_robber') {
      for (const { card: take } of trickCards.slice(0, -1)) {
        for (const give of hand) {
          const swapped = hand.map((c) => (c.id === give.id ? take : c));
          best = Math.max(best, this.valueOfHand(swapped, prediction, tricksWon, leads));
        }
      }
    }
    return best;
  }

  /**
   * The sensible bid changes after winning a trick with the Unreliable Narrator. A bid that can no
   * longer be met is left out as long as the other one still can.
   * `narratorsAfter` counts further Narrator effects on the same trick (Doppelgänger copies).
   */
  scoreNarratorDeltas(narratorsAfter = 0): ScoredDelta[] {
    const { obs } = this;
    const prediction = obs.prediction ?? 0;
    const legal = ([1, -1] as const)
      .filter((delta) => prediction + delta >= 0 && prediction + delta <= obs.round)
      .map((delta) => ({
        delta,
        value: this.applyNarrators(narratorsAfter, prediction + delta, (p) =>
          this.valueOfHand(obs.hand, p, obs.tricksWon, true)
        ),
      }));
    const reachable = legal.filter(({ delta }) => {
      const bid = prediction + delta;
      return (
        bid + narratorsAfter >= obs.tricksWon &&
        bid - narratorsAfter <= obs.tricksWon + obs.hand.length
      );
    });
    return reachable.length > 0 ? reachable : legal;
  }

  /** Every card that can be handed to the left neighbour after a Puppeteer trick */
  scorePasses(leads: boolean): ScoredPass[] {
    const { obs } = this;
    return obs.hand.map((card) => ({
      card,
      value: this.valueAfterPassing(obs.hand, card, obs.prediction ?? 0, obs.tricksWon, leads),
      strength: this.outlook(card, obs.hand.length, leads).hi,
    }));
  }

  /** Every swap of a hand card for a trick card the Grave Robber allows */
  scoreSwaps(sourceCardId: string, leads: boolean): ScoredSwap[] {
    const { obs } = this;
    const takeable = (obs.trick?.cards ?? [])
      .map((c) => c.card)
      .filter((c) => c.id !== sourceCardId && c.id !== 'grave_robber');
    const swaps: ScoredSwap[] = [];
    for (const take of takeable) {
      for (const give of obs.hand) {
        const hand = obs.hand.map((c) => (c.id === give.id ? take : c));
        swaps.push({
          give,
          take,
          value: this.valueOfHand(hand, obs.prediction ?? 0, obs.tricksWon, leads),
        });
      }
    }
    return swaps;
  }
}

export interface ScoredBid {
  bid: number;
  value: number;
}

export interface ScoredPlay {
  card: Card;
  choice?: PlayCardChoice;
  effective: EffectiveCardProps;
  value: number;
  /** Chance that this play wins the trick for the bot */
  winChance: number;
  /** Who holds the trick before and after this play (ignoring Dynamite) */
  winnerBefore: string | null;
  winnerAfter: string;
  /** True for a suited card that is neither trump nor the led suit */
  offSuit: boolean;
}

export interface ScoredDelta {
  delta: 1 | -1;
  value: number;
}

export interface ScoredPass {
  card: Card;
  value: number;
  /** Chance that the card wins a trick for a player who wants one */
  strength: number;
}

export interface ScoredSwap {
  give: Card;
  take: Card;
  value: number;
}

/** The option worth most; the first one wins ties */
export function pickBest<T extends { value: number }>(options: readonly T[]): T {
  if (options.length === 0) {
    throw new Error('No options to choose from.');
  }
  return options.reduce((best, option) => (option.value > best.value + 1e-9 ? option : best));
}
