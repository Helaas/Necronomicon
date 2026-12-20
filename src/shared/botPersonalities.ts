import type { BotObservation } from './botKnowledge.js';
import { pickBest, ScoredBid, ScoredPass, ScoredPlay } from './botStrategy.js';
import {
  BotPersonalityId,
  GameState,
  PlayerState,
  TrickState,
} from './types.js';

/**
 * Style knobs of a bot. They only choose between options the evaluator rates as nearly equal, so no
 * trait can make a bot play clearly worse.
 */
export interface BotTraits {
  /** -1 (bids low) .. 1 (bids high) */
  bidBias: number;
  /** -1 (wins late and cheaply) .. 1 (grabs tricks early with top cards) */
  tempo: number;
  /** -1 (hoards special cards) .. 1 (plays them as soon as possible) */
  chaos: number;
  /** 0 (always the same choice) .. 1 (random among near-equal choices) */
  whimsy: number;
  /** 0 .. 1: spoils the score leader's bid when that costs nothing */
  spite: number;
}

export type BotMood =
  | 'bidHit'
  | 'bidMissed'
  | 'trickExploded'
  | 'narratorTwist'
  | 'dreamerTriumph'
  | 'sabotage';

export interface BotPersonality {
  id: BotPersonalityId;
  name: string;
  title: string;
  tagline: string;
  traits: BotTraits;
  emotes: Record<BotMood, readonly string[]>;
}

export const BOT_PERSONALITIES: Record<BotPersonalityId, BotPersonality> = {
  abdul: {
    id: 'abdul',
    name: 'Abdul Alhazred',
    title: 'The Mad Arab',
    tagline: 'Bids high and lets chaos loose early.',
    traits: { bidBias: 1, tempo: 0.3, chaos: 1, whimsy: 0.2, spite: 0 },
    emotes: {
      bidHit: ['🔥', '😈'],
      bidMissed: ['🤪', '💀'],
      trickExploded: ['🔥', '🤩'],
      narratorTwist: ['📜', '🤪'],
      dreamerTriumph: ['🐙', '🤯'],
      sabotage: ['😈'],
    },
  },
  lavinia: {
    id: 'lavinia',
    name: 'Lavinia Whateley',
    title: 'The Recluse',
    tagline: 'Bids low, wins late and hoards her escapes.',
    traits: { bidBias: -1, tempo: -1, chaos: -1, whimsy: 0, spite: 0 },
    emotes: {
      bidHit: ['😌', '🤫'],
      bidMissed: ['😰', '🙈'],
      trickExploded: ['😱', '🙈'],
      narratorTwist: ['😟', '🤔'],
      dreamerTriumph: ['😴', '😮'],
      sabotage: ['🤫'],
    },
  },
  randolph: {
    id: 'randolph',
    name: 'Randolph Carter',
    title: 'The Dream-Quester',
    tagline: 'Counts every card and never gambles.',
    traits: { bidBias: 0, tempo: 0, chaos: 0, whimsy: 0, spite: 0 },
    emotes: {
      bidHit: ['🧐', '👌'],
      bidMissed: ['🤔', '😑'],
      trickExploded: ['😑', '🤨'],
      narratorTwist: ['🤔', '🧐'],
      dreamerTriumph: ['😴', '✨'],
      sabotage: ['🧐'],
    },
  },
  asenath: {
    id: 'asenath',
    name: 'Asenath Waite',
    title: 'The Mind-Thief',
    tagline: "Ruins the leader's bid whenever it costs her nothing.",
    traits: { bidBias: 0, tempo: 0, chaos: 0, whimsy: 0, spite: 1 },
    emotes: {
      bidHit: ['😏', '💅'],
      bidMissed: ['😒', '🙄'],
      trickExploded: ['😏', '🍿'],
      narratorTwist: ['😏', '👁️'],
      dreamerTriumph: ['👁️', '😮'],
      sabotage: ['😈', '😘'],
    },
  },
  herbert: {
    id: 'herbert',
    name: 'Herbert West',
    title: 'The Reanimator',
    tagline: 'Grabs his tricks early with his strongest cards.',
    traits: { bidBias: 0, tempo: 1, chaos: 0, whimsy: 0, spite: 0 },
    emotes: {
      bidHit: ['🧪', '💪'],
      bidMissed: ['😤', '💀'],
      trickExploded: ['😤', '🧟'],
      narratorTwist: ['🧪', '😤'],
      dreamerTriumph: ['🧟', '😲'],
      sabotage: ['💪'],
    },
  },
  keziah: {
    id: 'keziah',
    name: 'Keziah Mason',
    title: 'The Witch',
    tagline: 'Loves strange cards and crooked suits.',
    traits: { bidBias: 0, tempo: 0, chaos: 0.7, whimsy: 0.3, spite: 0 },
    emotes: {
      bidHit: ['🧙', '🔮'],
      bidMissed: ['🕸️', '🐀'],
      trickExploded: ['🧨', '🐀'],
      narratorTwist: ['🔮', '🧙'],
      dreamerTriumph: ['🔮', '🌙'],
      sabotage: ['🐀'],
    },
  },
  erich: {
    id: 'erich',
    name: 'Erich Zann',
    title: 'The Fiddler',
    tagline: 'Improvises whenever two choices sound alike.',
    traits: { bidBias: 0, tempo: 0, chaos: 0, whimsy: 1, spite: 0 },
    emotes: {
      bidHit: ['🎻', '🎶'],
      bidMissed: ['😵', '🎻'],
      trickExploded: ['🙉', '😵'],
      narratorTwist: ['🎶', '😵'],
      dreamerTriumph: ['🎶', '😮'],
      sabotage: ['🎻'],
    },
  },
};

const ALL_PERSONALITIES = Object.values(BOT_PERSONALITIES);

/** Plays and swaps within this many expected points of the best one count as nearly equal */
export const STYLE_WINDOW = 0.75;
/** A bid may differ from the neutral one when it costs at most this many expected points */
export const BID_WINDOW = 1.5;
/** Spoiling another player's bid must be practically free */
export const SPITE_WINDOW = 0.1;

/** Personality of a bot; older saves only have the name, and unknown bots play the neutral style. */
export function getBotPersonality(
  player: Pick<PlayerState, 'name' | 'botPersonality'>
): BotPersonality {
  return (
    (player.botPersonality && BOT_PERSONALITIES[player.botPersonality]) ||
    ALL_PERSONALITIES.find((p) => p.name === player.name) ||
    BOT_PERSONALITIES.randolph
  );
}

/** One line about how a bot plays, for the lobby and seat tooltips */
export function describeBot(player: Pick<PlayerState, 'name' | 'botPersonality'>): string {
  const { name, title, tagline } = getBotPersonality(player);
  return player.name === name ? `${title} — ${tagline}` : tagline;
}

/** Seats a random personality that is not at the table yet, or a nameless cultist when all are. */
export function pickNextBotPersonality(
  players: readonly Pick<PlayerState, 'name' | 'botPersonality'>[],
  rng: () => number = Math.random
): { name: string; personality: BotPersonalityId } {
  const free = ALL_PERSONALITIES.filter(
    (candidate) =>
      !players.some((p) => p.botPersonality === candidate.id || p.name === candidate.name)
  );
  if (free.length > 0) {
    const picked = free[Math.floor(rng() * free.length)];
    return { name: picked.name, personality: picked.id };
  }
  let number = players.length + 1;
  while (players.some((p) => p.name === `Cultist Bot ${number}`)) number += 1;
  return { name: `Cultist Bot ${number}`, personality: 'randolph' };
}

// --- Style choices -------------------------------------------------------------------------------

function nearlyBest<T extends { value: number }>(options: readonly T[], window: number): T[] {
  const best = pickBest(options).value;
  return options.filter((o) => o.value >= best - window);
}

/** Takes the option the style likes most; the evaluator's value settles ties */
function pickByTaste<T extends { value: number }>(
  options: readonly T[],
  tasteOf: (option: T) => number
): T {
  let picked = options[0];
  let pickedTaste = tasteOf(picked);
  for (const option of options.slice(1)) {
    const taste = tasteOf(option);
    const better =
      taste > pickedTaste + 1e-9 ||
      (Math.abs(taste - pickedTaste) <= 1e-9 && option.value > picked.value + 1e-9);
    if (better) {
      picked = option;
      pickedTaste = taste;
    }
  }
  return picked;
}

/** The neutral best bid, moved by at most one trick for a gambler or a cautious bot */
export function chooseBid(bids: readonly ScoredBid[], { traits }: BotPersonality): number {
  const neutral = pickBest(bids);
  if (traits.bidBias === 0) return neutral.bid;
  const step = traits.bidBias > 0 ? 1 : -1;
  const biased = bids.find((b) => b.bid === neutral.bid + step);
  const affordable = BID_WINDOW * Math.abs(traits.bidBias);
  return biased && biased.value >= neutral.value - affordable ? biased.bid : neutral.bid;
}

function isSpecialPlay(play: ScoredPlay): boolean {
  return play.card.kind !== 'number';
}

/** The opponent in front on points, if that is clear and they are ahead of everybody else */
export function findScoreLeader(obs: BotObservation): BotObservation['opponents'][number] | null {
  const sorted = [...obs.opponents].sort((a, b) => b.score - a.score);
  const [first, second] = sorted;
  if (!first || first.score <= 0 || (second && second.score === first.score)) return null;
  return first;
}

/** How much a play gets in the way of the leader's bid: 1 = spoils it, -1 = helps */
function spiteOf(play: ScoredPlay, obs: BotObservation): number {
  const leader = findScoreLeader(obs);
  const trick = obs.trick;
  if (!leader || leader.need === null || !trick) return 0;
  const leaderWantsTrick = leader.need > 0;
  const explodes = play.effective.kind === 'dynamite';
  const leaderPlayed = trick.cards.some((c) => c.playerId === leader.id);

  if (leaderPlayed) {
    // Their card is on the table: take the trick away, or leave them stuck with it
    const leaderIsWinning = play.winnerBefore === leader.id;
    if (!leaderIsWinning) return 0;
    const takenAway = explodes || play.winnerAfter !== leader.id;
    return takenAway === leaderWantsTrick ? 1 : -1;
  }
  // Still to play: make the trick hard to win when they need it, easy when they do not
  if (explodes) return leaderWantsTrick ? 1 : -1;
  const strength = 2 * play.winChance - 1;
  return leaderWantsTrick ? strength : -strength;
}

/** Picks a play in this bot's style among the ones that are about as good as the best */
export function choosePlay(
  plays: readonly ScoredPlay[],
  obs: BotObservation,
  { traits }: BotPersonality,
  rng: () => number
): ScoredPlay {
  if (traits.spite > 0) {
    const free = nearlyBest(plays, SPITE_WINDOW);
    return pickByTaste(free, (play) => traits.spite * spiteOf(play, obs));
  }
  if (traits.tempo === 0 && traits.chaos === 0 && traits.whimsy === 0) {
    return pickBest(plays);
  }
  return pickByTaste(
    nearlyBest(plays, STYLE_WINDOW),
    (play) =>
      traits.tempo * play.winChance +
      traits.chaos * (isSpecialPlay(play) ? 1 : 0) +
      traits.chaos * (play.offSuit ? 0.25 : 0) +
      traits.whimsy * rng()
  );
}

/** Puppeteer pass: the saboteur hands the leader what they can use least, if they sit to the left */
export function choosePass(
  passes: readonly ScoredPass[],
  obs: BotObservation,
  { traits }: BotPersonality,
  rng: () => number
): ScoredPass {
  if (traits.spite > 0) {
    const receiver = obs.opponents[0];
    const leader = findScoreLeader(obs);
    if (leader && receiver.id === leader.id && leader.need !== null) {
      const wantsTricks = leader.need > 0;
      return pickByTaste(nearlyBest(passes, SPITE_WINDOW), (pass) =>
        wantsTricks ? -pass.strength : pass.strength
      );
    }
  }
  if (traits.whimsy === 0) return pickBest(passes);
  return pickByTaste(nearlyBest(passes, STYLE_WINDOW), () => traits.whimsy * rng());
}

// --- Reactions -----------------------------------------------------------------------------------

export interface BotReaction {
  playerId: string;
  playerName: string;
  emoji: string;
  mood: BotMood;
}

/** The public facts needed to notice what changed between two updates of a room */
export interface ReactionSnapshot {
  round: number;
  completedTricks: number;
  roundEnded: boolean;
  bids: Record<string, number | null>;
  scores: Record<string, number>;
}

const MAX_REACTIONS_PER_EVENT = 2;

export function takeReactionSnapshot(state: GameState): ReactionSnapshot {
  return {
    round: state.round,
    completedTricks: state.roundTricks.length,
    roundEnded: state.phase === 'round_summary' || state.phase === 'game_over',
    bids: Object.fromEntries(state.players.map((p) => [p.id, p.prediction])),
    scores: Object.fromEntries(state.players.map((p) => [p.id, p.score])),
  };
}

function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** A trick after which the leader can no longer make their bid, to a saboteur's delight */
function isSabotage(state: GameState, trick: TrickState, saboteur: PlayerState): boolean {
  const rivals = state.players.filter((p) => p.id !== saboteur.id);
  const topScore = Math.max(...rivals.map((p) => p.score));
  const leaders = rivals.filter((p) => p.score === topScore);
  if (leaders.length !== 1 || topScore <= 0) return false;
  const [leader] = leaders;
  const need = (leader.prediction ?? 0) - leader.tricksWon;
  const left = state.round - state.tricksPlayedInRound;
  if (need === -1) return trick.winnerId === leader.id;
  // They needed this trick and every one after it, and the saboteur took it
  return need === left + 1 && trick.winnerId === saboteur.id;
}

/**
 * Emoji reactions of the bots to whatever happened since the previous update.
 * At most one per bot and two in total, so the table never drowns in bubbles.
 */
export function pickBotReactions(
  prev: ReactionSnapshot,
  state: GameState,
  rng: () => number = Math.random
): BotReaction[] {
  const bots = state.players.filter((p) => p.isBot);
  const moods = new Map<string, BotMood>();
  const react = (player: PlayerState | undefined, mood: BotMood) => {
    if (player?.isBot && !moods.has(player.id)) moods.set(player.id, mood);
  };
  const byId = (id: string | null) => state.players.find((p) => p.id === id);

  const ended = state.phase === 'round_summary' || state.phase === 'game_over';
  if (ended && !prev.roundEnded) {
    for (const bot of shuffled(bots, rng)) {
      const result = bot.history[bot.history.length - 1];
      if (result) react(bot, result.hit ? 'bidHit' : 'bidMissed');
    }
  } else if (state.round === prev.round && state.roundTricks.length > prev.completedTricks) {
    const trick = state.roundTricks[state.roundTricks.length - 1];
    const winner = trick.cards.find((c) => c.playerId === trick.wouldBeWinnerId);
    const cthulhuFell =
      winner?.effective.kind === 'dreamer' &&
      trick.cards.some((c) => c.effective.kind === 'cthulhu');
    if (cthulhuFell) {
      react(byId(trick.wouldBeWinnerId), 'dreamerTriumph');
      for (const bot of shuffled(bots, rng)) react(bot, 'dreamerTriumph');
    }
    if (trick.dynamited) {
      react(byId(trick.wouldBeWinnerId), 'trickExploded');
      const bomber = trick.cards.find((c) => c.effective.kind === 'dynamite');
      react(byId(bomber?.playerId ?? null), 'trickExploded');
    }
    for (const bot of bots) {
      if (getBotPersonality(bot).traits.spite > 0 && isSabotage(state, trick, bot)) {
        react(bot, 'sabotage');
      }
    }
  }

  const bidChanged = state.players.filter(
    (p) =>
      state.round === prev.round &&
      prev.bids[p.id] !== null &&
      prev.bids[p.id] !== undefined &&
      prev.bids[p.id] !== p.prediction
  );
  for (const player of bidChanged) react(player, 'narratorTwist');

  return [...moods.entries()].slice(0, MAX_REACTIONS_PER_EVENT).map(([playerId, mood]) => {
    const player = byId(playerId)!;
    const emotes = getBotPersonality(player).emotes[mood];
    return {
      playerId,
      playerName: player.name,
      emoji: emotes[Math.floor(rng() * emotes.length)],
      mood,
    };
  });
}
