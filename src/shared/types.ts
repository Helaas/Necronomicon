export const SUITS = ['red', 'blue', 'green', 'yellow'] as const;
export type Suit = (typeof SUITS)[number];

export const SPECIAL_CARD_IDS = [
  'shoggoth',
  'cthulhu',
  'dreamer',
  'dynamite',
  'deep_one',
  'puppeteer',
  'unreliable_narrator',
  'grave_robber',
  'doppelganger',
] as const;

export type SpecialCardId = (typeof SPECIAL_CARD_IDS)[number];

export type CardKind = 'number' | 'necromancer' | 'lunatic' | SpecialCardId;

export interface Card {
  id: string;
  kind: CardKind;
  suit?: Suit;
  rank?: number; // 1..13 for number cards
}

export interface PlayCardChoice {
  /** Required when playing Shoggoth (or Doppelgänger copying Shoggoth) */
  shoggothAs?: 'necromancer' | 'lunatic';
  /** Required when playing Puppeteer / Unreliable Narrator (or Doppelgänger copying either) */
  chosenSuit?: Suit;
}

export interface EffectiveCardProps {
  kind: Exclude<CardKind, 'doppelganger' | 'shoggoth' | 'deep_one'>;
  suit?: Suit;
  /** Numeric rank for suit comparison: 1..13, 7.5 for Puppeteer, 9.75 for Unreliable Narrator */
  value?: number;
  copiedFromDoppelganger?: boolean;
  shoggothMode?: 'necromancer' | 'lunatic';
}

export interface PlayedTrickCard {
  playerId: string;
  card: Card;
  choice?: PlayCardChoice;
  effective: EffectiveCardProps;
  /** True if placed into the trick via Grave Robber swap (has no effect) */
  swappedInByGraveRobber?: boolean;
}

export interface TrickState {
  trickNumber: number;
  leaderId: string;
  leadSuit: Suit | null;
  /** True if led by Necromancer/Cthulhu (or resolved to one after Lunatic lead), locking the trick to free-play */
  suitLockedFree: boolean;
  cards: PlayedTrickCard[];
  wouldBeWinnerId: string | null;
  winnerId: string | null;
  dynamited: boolean;
}

export type GamePhase =
  | 'lobby'
  | 'choosing_trump'
  | 'deep_one_trigger'
  | 'predicting'
  | 'playing'
  | 'resolving_narrator'
  | 'resolving_puppeteer'
  | 'resolving_grave_robber'
  | 'trick_complete'
  | 'round_summary'
  | 'game_over';

export interface GameSettings {
  specialCards: SpecialCardId[];
  /** Rulebook default true: sum of all predictions cannot equal round trick count */
  enforcePredictionRestriction: boolean;
  /** Optional custom max rounds (null uses official rulebook table for 3-8 players) */
  customMaxRounds: number | null;
  /** Bot pacing speed in ms */
  botDelayMs: number;
}

export interface PlayerRoundHistory {
  round: number;
  initialPrediction: number;
  finalPrediction: number;
  tricksWon: number;
  /** Number of tricks this player would have won had Dynamite not exploded them */
  dynamitedWins?: number;
  delta: number;
  cumulativeScore: number;
  hit: boolean;
}

export const BOT_PERSONALITY_IDS = [
  'abdul',
  'lavinia',
  'randolph',
  'asenath',
  'herbert',
  'keziah',
  'erich',
] as const;

export type BotPersonalityId = (typeof BOT_PERSONALITY_IDS)[number];

export interface PlayerState {
  id: string;
  name: string;
  isBot: boolean;
  /** Play style of a bot (absent for humans and for bots saved before personalities existed) */
  botPersonality?: BotPersonalityId;
  /** True when a bot temporarily plays this offline human's seat */
  botControlled: boolean;
  connected: boolean;
  seatIndex: number;
  score: number;
  hand: Card[];
  prediction: number | null;
  initialPrediction: number | null;
  tricksWon: number;
  /** Tricks this round where this player would have won before Dynamite cancelled the trick */
  dynamitedWins: number;
  readyForNextRound: boolean;
  history: PlayerRoundHistory[];
}

export type PendingEffect =
  | {
      type: 'narrator';
      targetPlayerId: string;
      sourceCardId: string;
    }
  | {
      type: 'puppeteer';
      sourceCardId: string;
      selections: Record<string, string>; // playerId -> cardId from hand
    }
  | {
      type: 'grave_robber';
      playerId: string;
      sourceCardId: string;
    };

export interface GameLogEntry {
  id: string;
  timestamp: number;
  round: number;
  message: string;
  tone?: 'normal' | 'highlight' | 'warning' | 'arcane';
}

export interface DeepOneSwapInfo {
  playerId: string;
  takenCard: Card;
  chosenSuit?: Suit | null;
}

export interface GameState {
  roomCode: string;
  hostId: string;
  phase: GamePhase;
  settings: GameSettings;
  players: PlayerState[];
  round: number;
  maxRounds: number;
  dealerIndex: number;
  activePlayerId: string | null;
  /** Top card currently face up on the remaining deck */
  trumpCardOnDeck: Card | null;
  /** Original card revealed when determining trump suit (what Doppelgänger copies) */
  doppelgangerTarget: Card | null;
  /** Public record when a player exchanged Deep One for the revealed trump card this round */
  deepOneSwap: DeepOneSwapInfo | null;
  trumpSuit: Suit | null;
  remainingDeckCount: number;
  currentTrick: TrickState | null;
  lastCompletedTrick: TrickState | null;
  /** Every completed trick of the current round (server only: the bots' card memory) */
  roundTricks: TrickState[];
  tricksPlayedInRound: number;
  dynamitedTricksInRound: number;
  pendingEffects: PendingEffect[];
  nextTrickLeaderId: string | null;
  logs: GameLogEntry[];
  winnerIds: string[];
}

/** Sanitized view sent over WebSocket to a specific client (hides other players' hands!) */
export interface PublicPlayerView {
  id: string;
  name: string;
  isBot: boolean;
  botPersonality?: BotPersonalityId;
  botControlled?: boolean;
  connected: boolean;
  seatIndex: number;
  score: number;
  handCount: number;
  prediction: number | null;
  initialPrediction: number | null;
  tricksWon: number;
  dynamitedWins: number;
  readyForNextRound: boolean;
  /** True during resolving_puppeteer when this player has locked in their card to pass */
  hasSelectedPassCard: boolean;
  history: PlayerRoundHistory[];
}

export interface ClientGameView {
  roomCode: string;
  hostId: string;
  youId: string | null;
  yourHand: Card[];
  yourSelectedPassCardId: string | null;
  phase: GamePhase;
  settings: GameSettings;
  players: PublicPlayerView[];
  round: number;
  maxRounds: number;
  dealerIndex: number;
  activePlayerId: string | null;
  trumpCardOnDeck: Card | null;
  doppelgangerTarget: Card | null;
  deepOneSwap: DeepOneSwapInfo | null;
  trumpSuit: Suit | null;
  remainingDeckCount: number;
  currentTrick: TrickState | null;
  lastCompletedTrick: TrickState | null;
  tricksPlayedInRound: number;
  dynamitedTricksInRound: number;
  activePendingEffect:
    | { type: 'narrator'; targetPlayerId: string }
    | { type: 'puppeteer'; waitingOnPlayerIds: string[] }
    | { type: 'grave_robber'; playerId: string; sourceCardId: string }
    | null;
  logs: GameLogEntry[];
  winnerIds: string[];
}
