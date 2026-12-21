import { PlayerRoundHistory, PublicPlayerView } from '../shared/types.js';

export type StatsPlayerInput = Pick<
  PublicPlayerView,
  'id' | 'name' | 'seatIndex' | 'history'
>;

export interface ScoreSeries {
  playerId: string;
  name: string;
  points: { round: number; score: number }[];
}

export interface PlayerGameStats {
  playerId: string;
  name: string;
  rounds: number;
  hits: number;
  hitRate: number;
  dynamitedTricks: number;
  biggestSwing: { round: number; delta: number } | null;
}

export interface RitualAward {
  id: 'oracle' | 'dynamite' | 'swing';
  title: string;
  playerIds: string[];
  detail: string;
}

function inSeatOrder(players: readonly StatsPlayerInput[]): StatsPlayerInput[] {
  return [...players].sort((a, b) => a.seatIndex - b.seatIndex);
}

export function formatSignedXp(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `\u2212${Math.abs(delta)}`;
  return '0';
}

export function buildScoreSeries(
  players: readonly StatsPlayerInput[]
): ScoreSeries[] {
  return inSeatOrder(players).map((player) => {
    const history: PlayerRoundHistory[] = player.history ?? [];
    return {
      playerId: player.id,
      name: player.name,
      points: [
        { round: 0, score: 0 },
        ...history.map((entry) => ({
          round: entry.round,
          score: entry.cumulativeScore,
        })),
      ],
    };
  });
}

export function computePlayerStats(
  players: readonly StatsPlayerInput[]
): PlayerGameStats[] {
  return inSeatOrder(players).map((player) => {
    const history = player.history ?? [];
    const rounds = history.length;
    let hits = 0;
    let dynamitedTricks = 0;
    let biggestSwing: { round: number; delta: number } | null = null;

    for (const entry of history) {
      if (entry.hit) hits += 1;
      dynamitedTricks += entry.dynamitedWins ?? 0;
      if (
        biggestSwing === null ||
        Math.abs(entry.delta) > Math.abs(biggestSwing.delta)
      ) {
        biggestSwing = { round: entry.round, delta: entry.delta };
      }
    }

    return {
      playerId: player.id,
      name: player.name,
      rounds,
      hits,
      hitRate: rounds > 0 ? hits / rounds : 0,
      dynamitedTricks,
      biggestSwing,
    };
  });
}

export function computeAwards(
  players: readonly StatsPlayerInput[]
): RitualAward[] {
  const stats = computePlayerStats(players);
  const withRounds = stats.filter((s) => s.rounds > 0);
  if (withRounds.length === 0) return [];

  const awards: RitualAward[] = [];

  // 1. Oracle — highest prediction hit rate
  const bestHitRate = Math.max(...withRounds.map((s) => s.hitRate));
  const oracleWinners = withRounds.filter(
    (s) => Math.abs(s.hitRate - bestHitRate) < 1e-9
  );
  const oracleRep = oracleWinners[0];
  awards.push({
    id: 'oracle',
    title: 'Dark Oracle',
    playerIds: oracleWinners.map((s) => s.playerId),
    detail: `${oracleRep.hits} of ${oracleRep.rounds} bids exact (${Math.round(
      bestHitRate * 100
    )}%)`,
  });

  // 2. Dynamite — most winning tricks blown up (omitted if nobody lost a trick to Dynamite)
  const maxDynamited = Math.max(...withRounds.map((s) => s.dynamitedTricks));
  if (maxDynamited > 0) {
    const dynamiteWinners = withRounds.filter(
      (s) => s.dynamitedTricks === maxDynamited
    );
    awards.push({
      id: 'dynamite',
      title: 'Powder-Cursed',
      playerIds: dynamiteWinners.map((s) => s.playerId),
      detail: `${maxDynamited} winning ${
        maxDynamited === 1 ? 'trick' : 'tricks'
      } blown up`,
    });
  }

  // 3. Swing — biggest single-round swing in either direction
  const withSwings = withRounds.filter((s) => s.biggestSwing !== null);
  if (withSwings.length > 0) {
    const maxAbsDelta = Math.max(
      ...withSwings.map((s) => Math.abs(s.biggestSwing!.delta))
    );
    const swingWinners = withSwings.filter(
      (s) => Math.abs(s.biggestSwing!.delta) === maxAbsDelta
    );
    const firstSwing = swingWinners[0].biggestSwing!;
    const allSameDelta = swingWinners.every(
      (s) => s.biggestSwing!.delta === firstSwing.delta
    );
    const allSameRound = swingWinners.every(
      (s) => s.biggestSwing!.round === firstSwing.round
    );

    let detail: string;
    if (allSameDelta && allSameRound) {
      detail = `${formatSignedXp(firstSwing.delta)} XP in round ${
        firstSwing.round
      }`;
    } else if (allSameDelta) {
      detail = `${formatSignedXp(firstSwing.delta)} XP in a single round`;
    } else {
      detail = `±${maxAbsDelta} XP in a single round`;
    }

    awards.push({
      id: 'swing',
      title: 'Wildest Omen',
      playerIds: swingWinners.map((s) => s.playerId),
      detail,
    });
  }

  return awards;
}
