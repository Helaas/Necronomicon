import React from 'react';
import {
  buildScoreSeries,
  RitualAward,
  StatsPlayerInput,
} from '../gameStats.js';

interface ScoreChartProps {
  players: readonly StatsPlayerInput[];
}

type MarkerShape =
  | 'circle'
  | 'square'
  | 'diamond'
  | 'tri-up'
  | 'tri-down'
  | 'cross'
  | 'ring'
  | 'box';

interface SeriesStyle {
  color: string;
  dash?: string;
  marker: MarkerShape;
}

const SERIES_STYLES: readonly SeriesStyle[] = [
  { color: '#f2cf7e', marker: 'circle' },
  { color: '#55a6ff', dash: '6 3', marker: 'square' },
  { color: '#ff6b81', dash: '2 3', marker: 'diamond' },
  { color: '#45e09b', dash: '8 3 2 3', marker: 'tri-up' },
  { color: '#c57bff', marker: 'tri-down' },
  { color: '#ff9f43', dash: '6 3', marker: 'cross' },
  { color: '#42f5e6', dash: '2 3', marker: 'ring' },
  { color: '#d8d4f2', dash: '8 3 2 3', marker: 'box' },
];

function renderMarker(
  shape: MarkerShape,
  cx: number,
  cy: number,
  r: number,
  color: string,
  key: string
): React.ReactNode {
  switch (shape) {
    case 'circle':
      return <circle key={key} cx={cx} cy={cy} r={r} fill={color} />;
    case 'ring':
      return (
        <circle
          key={key}
          cx={cx}
          cy={cy}
          r={r}
          fill="#151223"
          stroke={color}
          strokeWidth={1.6}
        />
      );
    case 'square':
      return (
        <rect
          key={key}
          x={cx - r}
          y={cy - r}
          width={r * 2}
          height={r * 2}
          fill={color}
        />
      );
    case 'box':
      return (
        <rect
          key={key}
          x={cx - r}
          y={cy - r}
          width={r * 2}
          height={r * 2}
          fill="#151223"
          stroke={color}
          strokeWidth={1.6}
        />
      );
    case 'diamond':
      return (
        <polygon
          key={key}
          points={`${cx},${cy - r * 1.25} ${cx + r * 1.25},${cy} ${cx},${
            cy + r * 1.25
          } ${cx - r * 1.25},${cy}`}
          fill={color}
        />
      );
    case 'tri-up':
      return (
        <polygon
          key={key}
          points={`${cx},${cy - r * 1.2} ${cx + r * 1.15},${cy + r} ${
            cx - r * 1.15
          },${cy + r}`}
          fill={color}
        />
      );
    case 'tri-down':
      return (
        <polygon
          key={key}
          points={`${cx},${cy + r * 1.2} ${cx + r * 1.15},${cy - r} ${
            cx - r * 1.15
          },${cy - r}`}
          fill={color}
        />
      );
    case 'cross':
      return (
        <path
          key={key}
          d={`M${cx - r},${cy} L${cx + r},${cy} M${cx},${cy - r} L${cx},${
            cy + r
          }`}
          stroke={color}
          strokeWidth={1.8}
          strokeLinecap="round"
        />
      );
  }
}

function getXTicks(maxRound: number): number[] {
  if (maxRound <= 0) return [0];
  const step = maxRound <= 8 ? 1 : maxRound <= 14 ? 2 : Math.ceil(maxRound / 5);
  const ticks: number[] = [];
  for (let r = 0; r <= maxRound; r += step) {
    ticks.push(r);
  }
  const last = ticks[ticks.length - 1];
  if (last !== maxRound) {
    if (maxRound - last < step * 0.5 && ticks.length > 1) {
      ticks[ticks.length - 1] = maxRound;
    } else {
      ticks.push(maxRound);
    }
  }
  return ticks;
}

export const ScoreChart: React.FC<ScoreChartProps> = ({ players }) => {
  const series = buildScoreSeries(players);
  const maxRound = series.reduce(
    (max, s) => Math.max(max, s.points[s.points.length - 1]?.round ?? 0),
    0
  );

  if (series.length === 0 || maxRound === 0) {
    return null;
  }

  let rawMin = 0;
  let rawMax = 0;
  for (const s of series) {
    for (const pt of s.points) {
      if (pt.score < rawMin) rawMin = pt.score;
      if (pt.score > rawMax) rawMax = pt.score;
    }
  }

  // Round y bounds outward to multiples of 10 and avoid a zero-height range
  let yMin = rawMin < 0 ? Math.floor(rawMin / 10) * 10 : 0;
  let yMax = rawMax > 0 ? Math.ceil(rawMax / 10) * 10 : 0;
  if (yMin === yMax) {
    yMin = -20;
    yMax = 20;
  }

  const width = 360;
  const height = 206;
  const padLeft = 40;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const xOf = (round: number) => padLeft + (round / maxRound) * plotW;
  const yOf = (score: number) =>
    padTop + ((yMax - score) / (yMax - yMin)) * plotH;

  const zeroY = yOf(0);
  const xTicks = getXTicks(maxRound);

  // Build non-overlapping y-axis ticks for min, 0, and max
  const yTicks: number[] = [];
  const pushYTick = (val: number) => {
    if (yTicks.includes(val)) return;
    if (yTicks.some((existing) => Math.abs(yOf(existing) - yOf(val)) < 13)) {
      return;
    }
    yTicks.push(val);
  };
  pushYTick(0);
  pushYTick(yMax);
  pushYTick(yMin);

  const markerRadius = maxRound > 12 ? 2.4 : 3.2;

  const ariaSummary = series
    .map((s) => {
      const finalScore = s.points[s.points.length - 1]?.score ?? 0;
      return `${s.name} ${finalScore} XP`;
    })
    .join(', ');

  return (
    <div className="score-chart-wrap">
      <svg
        className="score-chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Cumulative XP chart across ${maxRound} ${
          maxRound === 1 ? 'round' : 'rounds'
        }: ${ariaSummary}`}
      >
        {/* Subtle horizontal guide lines for min & max */}
        {yTicks
          .filter((v) => v !== 0)
          .map((v) => {
            const y = yOf(v);
            return (
              <line
                key={`grid-${v}`}
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(214, 188, 134, 0.14)"
                strokeWidth={1}
                strokeDasharray="3 4"
              />
            );
          })}

        {/* Vertical round guide lines */}
        {xTicks.map((r) => {
          const x = xOf(r);
          return (
            <line
              key={`xgrid-${r}`}
              x1={x}
              y1={padTop}
              x2={x}
              y2={padTop + plotH}
              stroke="rgba(214, 188, 134, 0.08)"
              strokeWidth={1}
            />
          );
        })}

        {/* Distinct zero line */}
        <line
          x1={padLeft}
          y1={zeroY}
          x2={width - padRight}
          y2={zeroY}
          stroke="rgba(242, 207, 126, 0.45)"
          strokeWidth={1.2}
        />

        {/* Y-axis labels */}
        {yTicks.map((v) => (
          <text
            key={`ylabel-${v}`}
            x={padLeft - 6}
            y={yOf(v) + 3.5}
            textAnchor="end"
            fontSize="10"
            fill={v === 0 ? '#f2cf7e' : '#9389ab'}
            fontWeight={v === 0 ? 700 : 500}
          >
            {v < 0 ? `\u2212${Math.abs(v)}` : v}
          </text>
        ))}

        {/* X-axis round labels */}
        {xTicks.map((r) => (
          <text
            key={`xlabel-${r}`}
            x={xOf(r)}
            y={height - 8}
            textAnchor="middle"
            fontSize="10"
            fill="#9389ab"
          >
            {r === 0 ? '0' : `R${r}`}
          </text>
        ))}

        {/* Player lines and markers */}
        {series.map((s, idx) => {
          const style = SERIES_STYLES[idx % SERIES_STYLES.length];
          const pathD = s.points
            .map((pt, pIdx) => {
              const x = xOf(pt.round).toFixed(1);
              const y = yOf(pt.score).toFixed(1);
              return `${pIdx === 0 ? 'M' : 'L'}${x},${y}`;
            })
            .join(' ');

          return (
            <g key={s.playerId}>
              <path
                d={pathD}
                fill="none"
                stroke={style.color}
                strokeWidth={2}
                strokeDasharray={style.dash}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {s.points.map((pt) =>
                renderMarker(
                  style.marker,
                  xOf(pt.round),
                  yOf(pt.score),
                  markerRadius,
                  style.color,
                  `${s.playerId}-r${pt.round}`
                )
              )}
            </g>
          );
        })}
      </svg>

      <div className="score-chart-legend" aria-label="Chart legend">
        {series.map((s, idx) => {
          const style = SERIES_STYLES[idx % SERIES_STYLES.length];
          const finalScore = s.points[s.points.length - 1]?.score ?? 0;
          return (
            <div key={s.playerId} className="score-legend-item">
              <svg
                width="24"
                height="12"
                viewBox="0 0 24 12"
                aria-hidden="true"
                style={{ flexShrink: 0 }}
              >
                <line
                  x1="1"
                  y1="6"
                  x2="23"
                  y2="6"
                  stroke={style.color}
                  strokeWidth={2}
                  strokeDasharray={style.dash}
                />
                {renderMarker(
                  style.marker,
                  12,
                  6,
                  3,
                  style.color,
                  `leg-${s.playerId}`
                )}
              </svg>
              <span className="score-legend-name">{s.name}</span>
              <span className="score-legend-xp">
                {finalScore < 0 ? `\u2212${Math.abs(finalScore)}` : finalScore}{' '}
                XP
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const AWARD_ICONS: Record<RitualAward['id'], string> = {
  oracle: '🔮',
  dynamite: '🧨',
  swing: '⚡',
};

interface RitualAwardsListProps {
  awards: readonly RitualAward[];
  players: readonly StatsPlayerInput[];
}

export const RitualAwardsList: React.FC<RitualAwardsListProps> = ({
  awards,
  players,
}) => {
  if (awards.length === 0) return null;

  const nameById = new Map(players.map((p) => [p.id, p.name]));

  return (
    <div className="ritual-awards-section" aria-label="Ritual awards">
      <div className="ritual-awards-heading">Ritual Awards</div>
      <div className="ritual-awards-grid">
        {awards.map((award) => {
          const winners = award.playerIds
            .map((id) => nameById.get(id) ?? 'Unknown')
            .join(' & ');
          return (
            <div key={award.id} className="ritual-award-card">
              <div className="ritual-award-title">
                <span aria-hidden="true">{AWARD_ICONS[award.id]}</span>{' '}
                {award.title}
              </div>
              <div className="ritual-award-winner">{winners}</div>
              <div className="ritual-award-detail">{award.detail}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
