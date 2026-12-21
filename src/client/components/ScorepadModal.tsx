import React, { useState } from 'react';
import { ClientGameView } from '../../shared/types.js';
import { computeAwards, computePlayerStats, formatSignedXp } from '../gameStats.js';
import { RitualAwardsList, ScoreChart } from './ScoreChart.js';

interface ScorepadModalProps {
  view: ClientGameView;
  onClose: () => void;
}

function formatSwing(swing: { round: number; delta: number } | null): string {
  return swing ? `${formatSignedXp(swing.delta)} (R${swing.round})` : '—';
}

export const ScorepadModal: React.FC<ScorepadModalProps> = ({ view, onClose }) => {
  const [tab, setTab] = useState<'scores' | 'chart' | 'log'>('scores');
  const completedRounds = view.players[0]?.history.length ?? 0;
  const playerStats = tab === 'chart' ? computePlayerStats(view.players) : [];
  const awards = tab === 'chart' ? computeAwards(view.players) : [];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scorepad-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <h2 id="scorepad-modal-title">Grimoire Scorepad &amp; Chronicle</h2>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onClose}
            aria-label="Close scorepad"
          >
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div className="scorepad-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'scores'}
              className={`btn scorepad-tab-btn ${tab === 'scores' ? 'btn-primary' : ''}`}
              onClick={() => setTab('scores')}
            >
              Scorepad
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chart'}
              className={`btn scorepad-tab-btn ${tab === 'chart' ? 'btn-primary' : ''}`}
              onClick={() => setTab('chart')}
            >
              Chart
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'log'}
              className={`btn scorepad-tab-btn ${tab === 'log' ? 'btn-primary' : ''}`}
              onClick={() => setTab('log')}
            >
              Ritual Log ({view.logs.length})
            </button>
          </div>

          {tab === 'scores' ? (
            <div className="score-table-wrap">
              <table className="score-table">
                <thead>
                  <tr>
                    <th>Rnd</th>
                    {view.players.map((p) => (
                      <th key={p.id}>
                        {p.name}
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                          {p.score} XP
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {completedRounds === 0 ? (
                    <tr>
                      <td colSpan={view.players.length + 1} style={{ color: 'var(--text-muted)' }}>
                        No rounds completed yet.
                      </td>
                    </tr>
                  ) : (
                    Array.from({ length: completedRounds }, (_, idx) => (
                      <tr key={idx}>
                        <td>
                          <strong>{idx + 1}</strong>
                        </td>
                        {view.players.map((p) => {
                          const entry = p.history[idx];
                          if (!entry) return <td key={p.id}>—</td>;
                          return (
                            <td key={p.id}>
                              <div className={entry.delta >= 0 ? 'delta-pos' : 'delta-neg'}>
                                {entry.cumulativeScore} ({entry.delta >= 0 ? `+${entry.delta}` : entry.delta})
                              </div>
                              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                                Won {entry.tricksWon} / Bid {entry.finalPrediction}
                                {entry.initialPrediction !== entry.finalPrediction
                                  ? ` (was ${entry.initialPrediction})`
                                  : ''}
                                {(entry.dynamitedWins ?? 0) > 0 && (
                                  <span
                                    style={{ color: 'var(--warning)', fontWeight: 700, marginLeft: 4 }}
                                    title={`${entry.dynamitedWins} winning trick(s) blown up by Dynamite (did not count toward bid)`}
                                  >
                                    🧨×{entry.dynamitedWins}
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : tab === 'chart' ? (
            completedRounds === 0 ? (
              <div className="chart-empty-state">
                <p>No completed rounds yet.</p>
                <span>
                  Finish Round 1 to see the XP progression chart, ritual awards, and player stats.
                </span>
              </div>
            ) : (
              <div className="chart-tab-content">
                <ScoreChart players={view.players} />

                <RitualAwardsList awards={awards} players={view.players} />

                <div className="score-table-wrap">
                  <table className="score-table">
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'left' }}>Cultist</th>
                        <th>Hit Rate</th>
                        <th>Blown Up</th>
                        <th>Biggest Swing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {playerStats.map((s) => (
                        <tr key={s.playerId}>
                          <td style={{ textAlign: 'left', fontWeight: 700 }}>{s.name}</td>
                          <td>
                            {Math.round(s.hitRate * 100)}%{' '}
                            <span style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>
                              ({s.hits}/{s.rounds})
                            </span>
                          </td>
                          <td>
                            {s.dynamitedTricks > 0 ? (
                              <span style={{ color: 'var(--warning)', fontWeight: 700 }}>
                                🧨 {s.dynamitedTricks}
                              </span>
                            ) : (
                              <span style={{ color: 'var(--text-muted)' }}>0</span>
                            )}
                          </td>
                          <td
                            className={
                              s.biggestSwing
                                ? s.biggestSwing.delta >= 0
                                  ? 'delta-pos'
                                  : 'delta-neg'
                                : ''
                            }
                          >
                            {formatSwing(s.biggestSwing)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[...view.logs].reverse().map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    fontSize: '0.85rem',
                    padding: '6px 10px',
                    borderRadius: 8,
                    background: 'var(--bg-elevated)',
                    color:
                      entry.tone === 'highlight'
                        ? 'var(--gold-bright)'
                        : entry.tone === 'warning'
                        ? 'var(--danger)'
                        : entry.tone === 'arcane'
                        ? 'var(--arcane-accent)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {entry.round > 0 ? `[R${entry.round}] ` : ''}
                  {entry.message}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
