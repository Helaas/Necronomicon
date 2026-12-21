import React, { useEffect } from 'react';
import { SUIT_META } from '../../shared/cards.js';
import {
  Card,
  PlayedTrickCard,
  PublicPlayerView,
  Suit,
  TrickState,
} from '../../shared/types.js';
import { CardView } from './CardView.js';

export function formatPlayedBadge(entry: PlayedTrickCard): string | null {
  if (entry.swappedInByGraveRobber) return 'Swapped in';
  if (entry.effective.shoggothMode) {
    return entry.effective.shoggothMode === 'necromancer'
      ? '🔮 As Necromancer'
      : '🌙 As Lunatic';
  }
  if (
    (entry.effective.kind === 'puppeteer' ||
      entry.effective.kind === 'unreliable_narrator') &&
    entry.effective.suit
  ) {
    const val = entry.effective.kind === 'puppeteer' ? '7½' : '9¾';
    return `${SUIT_META[entry.effective.suit].symbol} ${
      SUIT_META[entry.effective.suit].name
    } ${val}`;
  }
  if (entry.effective.copiedFromDoppelganger) {
    return 'Copied';
  }
  return null;
}

interface LastTrickModalProps {
  trick: TrickState;
  players: PublicPlayerView[];
  youId: string | null;
  trumpSuit: Suit | null;
  doppelgangerTarget: Card | null;
  onClose: () => void;
}

export const LastTrickModal: React.FC<LastTrickModalProps> = ({
  trick,
  players,
  youId,
  trumpSuit,
  doppelgangerTarget,
  onClose,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const playerName = (id: string | null): string => {
    if (!id) return 'Unknown';
    const player = players.find((p) => p.id === id);
    if (!player) return 'Unknown';
    return player.id === youId ? `${player.name} (You)` : player.name;
  };

  const leaderName = playerName(trick.leaderId);
  const winnerName = playerName(trick.winnerId);
  const wouldBeWinnerName = trick.wouldBeWinnerId
    ? playerName(trick.wouldBeWinnerId)
    : null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="last-trick-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <h2 id="last-trick-modal-title">
            Last Trick — Trick #{trick.trickNumber}
          </h2>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onClose}
            aria-label="Close last trick inspector"
          >
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div
            className={`last-trick-summary ${
              trick.dynamited ? 'is-dynamited' : ''
            }`}
          >
            <div className="last-trick-outcome">
              {trick.dynamited ? (
                <>
                  <strong>💥 Blown up by Dynamite — nobody won</strong>
                  {wouldBeWinnerName && (
                    <span className="last-trick-sub">
                      {wouldBeWinnerName} would have won and leads next
                    </span>
                  )}
                </>
              ) : (
                <strong>👑 {winnerName} won Trick #{trick.trickNumber}</strong>
              )}
            </div>
            <div className="last-trick-meta">
              <span>Led by {leaderName}</span>
              {trick.suitLockedFree ? (
                <span>• Free Play</span>
              ) : trick.leadSuit ? (
                <span>
                  • Lead: {SUIT_META[trick.leadSuit].symbol}{' '}
                  {SUIT_META[trick.leadSuit].name}
                </span>
              ) : null}
            </div>
          </div>

          <div className="last-trick-cards">
            {trick.cards.map((entry, idx) => {
              const isLeader = entry.playerId === trick.leaderId;
              const isWinner =
                !trick.dynamited && entry.playerId === trick.winnerId;
              const playedBadge = formatPlayedBadge(entry);
              const badgeClass =
                entry.effective.shoggothMode === 'necromancer'
                  ? 'badge-necro'
                  : entry.effective.shoggothMode === 'lunatic'
                  ? 'badge-lunatic'
                  : '';

              return (
                <div
                  key={`${entry.playerId}-${entry.card.id}-${idx}`}
                  className={`last-trick-card-item ${
                    isWinner ? 'is-winner' : ''
                  }`}
                >
                  <div className="last-trick-card-header">
                    <span className="last-trick-order">#{idx + 1}</span>
                    <span
                      className="last-trick-player-name"
                      title={playerName(entry.playerId)}
                    >
                      {playerName(entry.playerId)}
                    </span>
                  </div>

                  <CardView
                    card={entry.card}
                    trumpSuit={trumpSuit}
                    doppelgangerTarget={doppelgangerTarget}
                    playedEffective={entry.effective}
                    size="table"
                    winner={isWinner}
                  />

                  <div className="last-trick-tags">
                    {isLeader && <span className="badge-tag">Led</span>}
                    {isWinner && (
                      <span className="played-slot-badge">👑 Won</span>
                    )}
                    {playedBadge && (
                      <span className={`played-slot-badge ${badgeClass}`}>
                        {playedBadge}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
