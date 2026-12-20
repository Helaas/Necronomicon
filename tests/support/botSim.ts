/**
 * Seeded all-bot self-play, used to measure how well the bots bid and play.
 *
 *   npm run sim:bots                          # every table size, with and without specials
 *   npm run sim:bots -- --games 400 --seed 7  # more games / another seed
 */
import { pathToFileURL } from 'node:url';
import { stepBotAction } from '../../src/shared/bot.js';
import { pickNextBotPersonality } from '../../src/shared/botPersonalities.js';
import {
  addPlayerToLobby,
  advanceAfterTrickComplete,
  createInitialGameState,
  markReadyForNextRound,
  startGame,
  updateSettings,
} from '../../src/shared/engine.js';
import { GameState, SPECIAL_CARD_IDS, SpecialCardId } from '../../src/shared/types.js';

export type BotStep = (state: GameState, rng: () => number) => boolean;

export interface SelfPlayOptions {
  games: number;
  players: number;
  specials?: readonly SpecialCardId[];
  seed?: number;
  /** Bot brain to measure (defaults to the real one) */
  step?: BotStep;
  /** Called with every finished game */
  onGameOver?: (state: GameState) => void;
}

export interface BidStats {
  /** Player-rounds measured */
  rounds: number;
  hitRate: number;
  /** Mean score per player per round */
  meanScore: number;
  /** Mean of tricks won minus the final bid (after Unreliable Narrator changes) */
  bias: number;
  /** Mean of tricks won minus the bid as first announced */
  initialBias: number;
}

export interface SelfPlayReport {
  overall: BidStats;
  byRoundBucket: Record<string, BidStats>;
  byBot: Record<string, BidStats>;
  narratorChoices: number;
  /** Narrator choices that picked an unreachable bid while the other one was reachable */
  dominatedNarratorChoices: number;
}

/** Small deterministic PRNG (mulberry32) */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class StatsAccumulator {
  private rounds = 0;
  private hits = 0;
  private score = 0;
  private diff = 0;
  private initialDiff = 0;

  add(entry: GameState['players'][number]['history'][number]): void {
    this.rounds += 1;
    this.hits += entry.hit ? 1 : 0;
    this.score += entry.delta;
    this.diff += entry.tricksWon - entry.finalPrediction;
    this.initialDiff += entry.tricksWon - entry.initialPrediction;
  }

  result(): BidStats {
    const n = Math.max(1, this.rounds);
    return {
      rounds: this.rounds,
      hitRate: this.hits / n,
      meanScore: this.score / n,
      bias: this.diff / n,
      initialBias: this.initialDiff / n,
    };
  }
}

const ROUND_BUCKETS: { label: string; max: number }[] = [
  { label: '1-3', max: 3 },
  { label: '4-7', max: 7 },
  { label: '8-12', max: 12 },
  { label: '13-20', max: 20 },
];

/** A bid is reachable when it is neither below the tricks already won nor above what is still possible. */
export function isReachableBid(
  bid: number,
  tricksWon: number,
  tricksLeft: number,
  round: number
): boolean {
  return bid >= 0 && bid <= round && bid >= tricksWon && bid <= tricksWon + tricksLeft;
}

export function createBotTable(
  players: number,
  specials: readonly SpecialCardId[],
  rng: () => number
): GameState {
  const host = pickNextBotPersonality([], rng);
  const state = createInitialGameState('SIM', 'bot-0', host.name);
  state.players[0].isBot = true;
  state.players[0].botPersonality = host.personality;
  for (let seat = 1; seat < players; seat++) {
    const { name, personality } = pickNextBotPersonality(state.players, rng);
    addPlayerToLobby(state, `bot-${seat}`, name, true, personality);
  }
  updateSettings(state, 'bot-0', { specialCards: [...specials] });
  return state;
}

export function runSelfPlay(options: SelfPlayOptions): SelfPlayReport {
  const { games, players, specials = [], seed = 1, step = stepBotAction } = options;
  const rng = createRng(seed);
  const overall = new StatsAccumulator();
  const byRoundBucket = new Map<string, StatsAccumulator>();
  const byBot = new Map<string, StatsAccumulator>();
  let narratorChoices = 0;
  let dominatedNarratorChoices = 0;

  const statsFor = (map: Map<string, StatsAccumulator>, key: string): StatsAccumulator => {
    let stats = map.get(key);
    if (!stats) {
      stats = new StatsAccumulator();
      map.set(key, stats);
    }
    return stats;
  };

  for (let game = 0; game < games; game++) {
    const state = createBotTable(players, specials, rng);
    startGame(state, state.hostId, { rng });

    while (state.phase !== 'game_over') {
      if (state.phase === 'trick_complete') {
        advanceAfterTrickComplete(state);
        continue;
      }
      if (state.phase === 'round_summary') {
        markReadyForNextRound(state, state.hostId, { forceByHost: true, rng });
        continue;
      }

      // With two Narrators in one trick only the last choice settles the bid
      const settlesBid =
        state.phase === 'resolving_narrator' && state.pendingEffects[1]?.type !== 'narrator';
      const narratorId = settlesBid ? state.activePlayerId : null;
      const chooser = state.players.find((p) => p.id === narratorId);
      const bidBefore = chooser?.prediction ?? 0;

      if (!step(state, rng)) {
        throw new Error(`Bot did not act in phase "${state.phase}" (round ${state.round}).`);
      }

      if (chooser) {
        const picked = chooser.prediction ?? 0;
        const other = 2 * bidBefore - picked;
        const left = state.round - state.tricksPlayedInRound;
        narratorChoices += 1;
        if (
          !isReachableBid(picked, chooser.tricksWon, left, state.round) &&
          isReachableBid(other, chooser.tricksWon, left, state.round)
        ) {
          dominatedNarratorChoices += 1;
        }
      }
    }

    for (const player of state.players) {
      for (const entry of player.history) {
        overall.add(entry);
        const bucket = ROUND_BUCKETS.find((b) => entry.round <= b.max) ?? ROUND_BUCKETS[3];
        statsFor(byRoundBucket, bucket.label).add(entry);
        statsFor(byBot, player.name).add(entry);
      }
    }
    options.onGameOver?.(state);
  }

  const toRecord = (map: Map<string, StatsAccumulator>): Record<string, BidStats> =>
    Object.fromEntries([...map.entries()].map(([key, stats]) => [key, stats.result()]));

  return {
    overall: overall.result(),
    byRoundBucket: toRecord(byRoundBucket),
    byBot: toRecord(byBot),
    narratorChoices,
    dominatedNarratorChoices,
  };
}

function formatStats(stats: BidStats): string {
  const signed = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
  return [
    `${(stats.hitRate * 100).toFixed(1)}%`.padStart(7),
    stats.meanScore.toFixed(2).padStart(7),
    signed(stats.bias).padStart(7),
    signed(stats.initialBias).padStart(7),
  ].join(' ');
}

function main(): void {
  const readFlag = (name: string, fallback: number): number => {
    const idx = process.argv.indexOf(`--${name}`);
    return idx === -1 ? fallback : Number(process.argv[idx + 1]);
  };
  const games = readFlag('games', 150);
  const seed = readFlag('seed', 1);

  console.log(`Self-play, ${games} games per table, seed ${seed}`);
  console.log('score = mean per player per round; bias = tricks won - final bid; first = tricks won - first bid\n');

  for (const { label, specials } of [
    { label: 'base deck', specials: [] as SpecialCardId[] },
    { label: 'all 9 specials', specials: [...SPECIAL_CARD_IDS] },
  ]) {
    for (let players = 3; players <= 8; players++) {
      const report = runSelfPlay({ games, players, specials, seed });
      console.log(`${players} players, ${label}`.padEnd(28) + '    hit   score    bias   first');
      console.log('  overall'.padEnd(28) + formatStats(report.overall));
      for (const bucket of ROUND_BUCKETS) {
        const stats = report.byRoundBucket[bucket.label];
        if (stats) console.log(`  rounds ${bucket.label}`.padEnd(28) + formatStats(stats));
      }
      for (const [name, stats] of Object.entries(report.byBot).sort()) {
        console.log(`    ${name}`.padEnd(28) + formatStats(stats));
      }
      if (report.narratorChoices > 0) {
        console.log(
          `  dominated Narrator choices: ${report.dominatedNarratorChoices} of ${report.narratorChoices}`
        );
      }
      console.log('');
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
