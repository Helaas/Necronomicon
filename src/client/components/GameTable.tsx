import React, { useEffect, useMemo, useState } from 'react';
import {
  formatCardName,
  SPECIAL_CARD_META,
  SUIT_META,
} from '../../shared/cards.js';
import { ClientMessage } from '../../shared/protocol.js';
import {
  canPlayCard,
  getForbiddenPrediction,
  getRequiredChoiceType,
} from '../../shared/rules.js';
import {
  Card,
  ClientGameView,
  PlayedTrickCard,
  SpecialCardId,
  SUITS,
} from '../../shared/types.js';
import { PlayerReactionBubble } from '../hooks/useNecronomiconSocket.js';
import { getCardArtworkUrl } from '../cardArt.js';
import { CardView } from './CardView.js';

interface GameTableProps {
  view: ClientGameView;
  reactions: Record<string, PlayerReactionBubble>;
  sendMessage: (msg: ClientMessage) => void;
  onOpenRules: () => void;
  onOpenScorepad: () => void;
}

const REACTION_EMOJIS = ['🔮', '🔥', '😱', '💀', '👏', '🐙'];

function formatPlayedBadge(entry: PlayedTrickCard): string | null {
  if (entry.swappedInByGraveRobber) return 'Swapped in';
  if (entry.effective.shoggothMode) {
    return entry.effective.shoggothMode === 'necromancer'
      ? 'as Necromancer'
      : 'as Lunatic';
  }
  if (
    (entry.effective.kind === 'puppeteer' ||
      entry.effective.kind === 'unreliable_narrator') &&
    entry.effective.suit
  ) {
    const val = entry.effective.kind === 'puppeteer' ? '7½' : '9¾';
    return `${SUIT_META[entry.effective.suit].name} ${val}`;
  }
  if (entry.effective.copiedFromDoppelganger) {
    return 'Copied';
  }
  return null;
}

function getCardRuleSummary(card: Card, doppelgangerTarget: Card | null): string {
  if (card.kind === 'number' && card.suit && card.rank !== undefined) {
    return `${SUIT_META[card.suit].name} suit, rank ${card.rank} (1–13). Must follow lead suit if able.`;
  }
  if (card.kind === 'necromancer') {
    return 'Unsuited — may always be played. First Necromancer in a trick wins (unless Cthulhu is played).';
  }
  if (card.kind === 'lunatic') {
    return 'Unsuited — may always be played. Lower than all number cards.';
  }
  if (card.kind === 'doppelganger' && doppelgangerTarget) {
    return `Copies ${formatCardName(doppelgangerTarget)} and all its effects.`;
  }
  return SPECIAL_CARD_META[card.kind as SpecialCardId]?.description ?? '';
}

export const GameTable: React.FC<GameTableProps> = ({
  view,
  reactions,
  sendMessage,
  onOpenRules,
  onOpenScorepad,
}) => {
  const [selectedHandCardId, setSelectedHandCardId] = useState<string | null>(null);
  const [selectedRobberTrickCardId, setSelectedRobberTrickCardId] = useState<string | null>(
    null
  );
  const [showReactions, setShowReactions] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showTrumpInspector, setShowTrumpInspector] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const you = view.players.find((p) => p.id === view.youId) ?? null;
  const isHost = view.youId === view.hostId;
  const isMyTurn = Boolean(view.youId && view.activePlayerId === view.youId);

  // Clear stale selections when hand or phase changes
  useEffect(() => {
    if (
      selectedHandCardId &&
      !view.yourHand.some((c) => c.id === selectedHandCardId)
    ) {
      setSelectedHandCardId(null);
    }
  }, [view.yourHand, selectedHandCardId]);

  useEffect(() => {
    if (view.phase !== 'resolving_grave_robber') {
      setSelectedRobberTrickCardId(null);
    }
  }, [view.phase]);

  // Arrange opponents clockwise starting to your left
  const opponents = useMemo(() => {
    if (!you) return view.players;
    const count = view.players.length;
    const ordered = [];
    for (let offset = 1; offset < count; offset++) {
      ordered.push(view.players[(you.seatIndex + offset) % count]);
    }
    return ordered;
  }, [view.players, you]);

  const leftNeighbor = useMemo(() => {
    if (!you) return null;
    return view.players[(you.seatIndex + 1) % view.players.length] ?? null;
  }, [view.players, you]);

  const selectedCard = useMemo(
    () => view.yourHand.find((c) => c.id === selectedHandCardId) ?? null,
    [view.yourHand, selectedHandCardId]
  );

  const activePlayer = useMemo(
    () => view.players.find((p) => p.id === view.activePlayerId) ?? null,
    [view.players, view.activePlayerId]
  );

  const dealerPlayer = view.players[view.dealerIndex] ?? null;

  const totalPredicted = view.players.reduce(
    (sum, p) => sum + (p.prediction ?? 0),
    0
  );
  const everyonePredicted = view.players.every((p) => p.prediction !== null);

  const forbiddenBid = useMemo(() => {
    if (view.phase !== 'predicting' || !isMyTurn) return null;
    const predictedCount = view.players.filter((p) => p.prediction !== null).length;
    const isLast = predictedCount === view.players.length - 1;
    return getForbiddenPrediction(
      view.round,
      view.players.map((p) => p.prediction),
      isLast,
      view.settings.enforcePredictionRestriction
    );
  }, [view, isMyTurn]);

  const displayTrick =
    view.currentTrick ??
    (view.phase === 'trick_complete' ? view.lastCompletedTrick : null);

  const handlePlaySimpleCard = (card: Card) => {
    const reqChoice = getRequiredChoiceType(card, view.doppelgangerTarget);
    if (reqChoice !== null) return;
    sendMessage({ type: 'play_card', cardId: card.id });
    setSelectedHandCardId(null);
  };

  const handleCopyInvite = async () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${view.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="table-viewport">
      {/* Top Header Bar */}
      <header className="table-topbar">
        <div className="topbar-stats">
          <span className="stat-pill" title="Current Round">
            R{view.round}/{view.maxRounds}
          </span>

          <button
            type="button"
            className={`stat-pill ${
              view.trumpSuit ? `trump-${view.trumpSuit}` : ''
            }`}
            style={{ minHeight: 48, cursor: 'pointer', padding: '6px 12px' }}
            onClick={() => setShowTrumpInspector((v) => !v)}
            aria-label="Inspect trump card and Doppelgänger target"
          >
            {view.trumpSuit ? (
              <>
                {SUIT_META[view.trumpSuit].symbol} {SUIT_META[view.trumpSuit].name}{' '}
                Trump
              </>
            ) : view.phase === 'choosing_trump' ||
              view.phase === 'deep_one_trigger' ? (
              'Choosing Trump...'
            ) : (
              '∅ No Trump'
            )}
          </button>

          <span className="stat-pill" title="Sum of predicted tricks vs total tricks">
            Bids: {totalPredicted}/{view.round}
            {!everyonePredicted && view.phase === 'predicting' ? '…' : ''}
          </span>
        </div>

        <nav className="topbar-actions" aria-label="Game controls">
          <button
            type="button"
            className="icon-action-btn"
            onClick={() => setShowReactions((v) => !v)}
            aria-label="Reactions"
            title="Send Reaction"
          >
            💬
          </button>
          <button
            type="button"
            className="icon-action-btn"
            onClick={onOpenScorepad}
            aria-label="Open Scorepad and Log"
            title="Scorepad & Log"
          >
            📜
          </button>
          <button
            type="button"
            className="icon-action-btn"
            onClick={onOpenRules}
            aria-label="Open Rules"
            title="Rules & Cards"
          >
            📖
          </button>
          <button
            type="button"
            className="icon-action-btn"
            onClick={() => setShowMenu((v) => !v)}
            aria-label="Room Menu"
            title="Room Menu"
          >
            ☰
          </button>
        </nav>
      </header>

      {/* Optional Popovers for Reactions, Trump Inspector, or Room Menu */}
      {showReactions && (
        <div
          style={{
            padding: '6px 12px',
            background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <div className="reaction-bar-popover">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="emoji-btn"
                onClick={() => {
                  sendMessage({ type: 'send_reaction', emoji });
                  setShowReactions(false);
                }}
                aria-label={`React with ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}

      {showTrumpInspector && (
        <div
          style={{
            padding: '8px 14px',
            background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border-gold)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            fontSize: '0.84rem',
          }}
        >
          <div>
            <div>
              <strong>Trump Card on Deck:</strong>{' '}
              {view.trumpCardOnDeck ? formatCardName(view.trumpCardOnDeck) : 'None (all cards dealt)'}
            </div>
            {view.settings.specialCards.includes('doppelganger') && (
              <div style={{ color: 'var(--arcane-accent)' }}>
                <strong>Doppelgänger Copies:</strong>{' '}
                {view.doppelgangerTarget
                  ? formatCardName(view.doppelgangerTarget)
                  : 'None'}
              </div>
            )}
            <div style={{ color: 'var(--text-muted)' }}>
              Starting Marker: {dealerPlayer?.name ?? '—'} • Undealt Deck:{' '}
              {view.remainingDeckCount}
            </div>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => setShowTrumpInspector(false)}
          >
            Close
          </button>
        </div>
      )}

      {showMenu && (
        <div
          style={{
            padding: '8px 14px',
            background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border-gold)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <span style={{ fontSize: '0.88rem' }}>
            Room Code: <strong style={{ color: 'var(--gold-bright)' }}>{view.roomCode}</strong>
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="btn" onClick={handleCopyInvite}>
              {copiedLink ? '✓ Copied!' : '🔗 Copy Room Link'}
            </button>
            {isHost && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setShowMenu(false);
                  sendMessage({ type: 'return_to_lobby' });
                }}
              >
                Return to Lobby
              </button>
            )}
            <button type="button" className="btn" onClick={() => setShowMenu(false)}>
              Close
            </button>
          </div>
        </div>
      )}

      {/* Opponents Strip */}
      {opponents.length > 0 && (
        <section className="opponents-strip" aria-label="Opponents">
          {opponents.map((opp) => {
            const isOppTurn = view.activePlayerId === opp.id;
            const isDealer = opp.seatIndex === view.dealerIndex;
            const bidStateClass =
              opp.prediction === null
                ? ''
                : opp.tricksWon === opp.prediction
                ? 'hit'
                : opp.tricksWon > opp.prediction
                ? 'over'
                : '';
            const reaction = reactions[opp.id];

            return (
              <div
                key={opp.id}
                className={`player-seat-card ${isOppTurn ? 'active-turn' : ''}`}
              >
                {reaction && (
                  <div className="reaction-bubble" aria-live="polite">
                    {reaction.emoji}
                  </div>
                )}
                <div className="seat-top-line">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                    <span
                      className={`status-dot ${opp.connected ? 'online' : 'offline'}`}
                    />
                    <span className="seat-name" title={opp.name}>
                      {opp.name}
                    </span>
                  </div>
                  {isDealer && (
                    <span
                      title="Starting Marker (Dealer)"
                      style={{ color: 'var(--gold-bright)', fontSize: '0.8rem', fontWeight: 700 }}
                    >
                      ★
                    </span>
                  )}
                </div>
                <div className="seat-bottom-line">
                  <span className={`bid-chip ${bidStateClass}`}>
                    {opp.prediction === null
                      ? 'Bid: —'
                      : `${opp.tricksWon}/${opp.prediction}`}
                  </span>
                  <span>
                    {opp.score} XP • 🂠{opp.handCount}
                  </span>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Center Ritual Arena */}
      <main className="center-arena">
        {/* Active or Just-Completed Trick */}
        {displayTrick &&
          view.phase !== 'round_summary' &&
          view.phase !== 'game_over' && (
            <>
              <div className="arena-status-line" role="status" aria-live="polite">
                {view.phase === 'trick_complete' ? (
                  displayTrick.dynamited ? (
                    <strong style={{ color: 'var(--warning)' }}>
                      💥 Dynamite Exploded! Nobody wins Trick #{displayTrick.trickNumber} —{' '}
                      {
                        view.players.find((p) => p.id === displayTrick.wouldBeWinnerId)
                          ?.name
                      }{' '}
                      leads next!
                    </strong>
                  ) : (
                    <strong style={{ color: 'var(--gold-bright)' }}>
                      ✦{' '}
                      {view.players.find((p) => p.id === displayTrick.winnerId)?.name}{' '}
                      wins Trick #{displayTrick.trickNumber}!
                    </strong>
                  )
                ) : displayTrick.suitLockedFree ? (
                  'Trick #' +
                  displayTrick.trickNumber +
                  ' • Free Play — Any card may be played'
                ) : displayTrick.leadSuit ? (
                  <span>
                    Trick #{displayTrick.trickNumber} • Lead Suit:{' '}
                    <strong style={{ color: 'var(--gold-bright)' }}>
                      {SUIT_META[displayTrick.leadSuit].symbol}{' '}
                      {SUIT_META[displayTrick.leadSuit].name}
                    </strong>
                  </span>
                ) : displayTrick.cards.length === 0 ? (
                  `Trick #${displayTrick.trickNumber} — ${
                    activePlayer?.name ?? 'Leader'
                  } leads`
                ) : (
                  `Trick #${displayTrick.trickNumber} — Open lead (next suited card sets lead suit)`
                )}
              </div>

              <div className="trick-cards-stage">
                {displayTrick.cards.map((entry, idx) => {
                  const owner = view.players.find((p) => p.id === entry.playerId);
                  const badge = formatPlayedBadge(entry);
                  const isWinning =
                    view.phase === 'trick_complete' &&
                    !displayTrick.dynamited &&
                    displayTrick.winnerId === entry.playerId;
                  return (
                    <div key={`${entry.playerId}-${idx}`} className="played-slot">
                      <span className="played-slot-owner">
                        {idx + 1}. {owner?.name ?? 'Player'}
                      </span>
                      <CardView
                        card={entry.card}
                        trumpSuit={view.trumpSuit}
                        doppelgangerTarget={view.doppelgangerTarget}
                        size="table"
                        winner={isWinning}
                      />
                      {badge && <span className="played-slot-badge">{badge}</span>}
                    </div>
                  );
                })}
              </div>

              {view.phase === 'trick_complete' && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => sendMessage({ type: 'skip_trick_wait' })}
                >
                  Continue →
                </button>
              )}
            </>
          )}

        {/* Phase-Specific Interactive Panels */}
        {view.phase === 'choosing_trump' && (
          <div className="phase-prompt-card" role="region" aria-label="Choose Trump Suit">
            <h2 className="prompt-title">
              {view.trumpCardOnDeck
                ? `${formatCardName(view.trumpCardOnDeck)} Revealed!`
                : 'Choose Trump Suit'}
            </h2>
            {view.trumpCardOnDeck && (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <CardView card={view.trumpCardOnDeck} size="small" />
              </div>
            )}
            {isMyTurn ? (
              <>
                <p className="prompt-desc">
                  You hold the Starting Marker. Inspect your hand below and choose the
                  trump suit for Round {view.round}:
                </p>
                <div className="suit-choice-grid cols-4">
                  {SUITS.map((suit) => (
                    <button
                      key={suit}
                      type="button"
                      className={`btn btn-suit-${suit}`}
                      onClick={() => sendMessage({ type: 'choose_trump', suit })}
                    >
                      {SUIT_META[suit].symbol} {SUIT_META[suit].name}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="prompt-desc">
                Waiting for <strong>{activePlayer?.name}</strong> (Starting Marker) to
                choose the trump suit...
              </p>
            )}
          </div>
        )}

        {view.phase === 'deep_one_trigger' && (
          <div className="phase-prompt-card" role="region" aria-label="Deep One Trump Choice">
            <h2 className="prompt-title">🌊 The Deep One Rises!</h2>
            {isMyTurn ? (
              <>
                <p className="prompt-desc">
                  Your <strong>Deep One</strong> was exchanged for{' '}
                  <strong>
                    {view.doppelgangerTarget
                      ? formatCardName(view.doppelgangerTarget)
                      : 'the trump card'}
                  </strong>{' '}
                  (now in your hand). Choose the trump suit or declare No Trumps:
                </p>
                <div className="suit-choice-grid cols-4">
                  {SUITS.map((suit) => (
                    <button
                      key={suit}
                      type="button"
                      className={`btn btn-suit-${suit}`}
                      onClick={() => sendMessage({ type: 'resolve_deep_one', suit })}
                    >
                      {SUIT_META[suit].symbol} {SUIT_META[suit].name}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => sendMessage({ type: 'resolve_deep_one', suit: null })}
                >
                  ∅ Declare No Trumps
                </button>
              </>
            ) : (
              <p className="prompt-desc">
                <strong>{activePlayer?.name}</strong> exchanged the Deep One for the
                revealed trump card and is choosing trumps...
              </p>
            )}
          </div>
        )}

        {view.phase === 'predicting' && (
          <div className="phase-prompt-card" role="region" aria-label="Trick Prediction">
            <h2 className="prompt-title">
              {isMyTurn
                ? `Predict Your Tricks (Round ${view.round})`
                : `${activePlayer?.name} is predicting...`}
            </h2>
            {isMyTurn ? (
              <>
                <p className="prompt-desc">
                  Current total predicted: <strong>{totalPredicted}</strong> of{' '}
                  <strong>{view.round}</strong> tricks.
                  {forbiddenBid !== null && (
                    <span style={{ color: 'var(--warning)', display: 'block', marginTop: 2 }}>
                      You cannot bid {forbiddenBid} (total predictions cannot equal {view.round}).
                    </span>
                  )}
                </p>
                <div className="prediction-grid">
                  {Array.from({ length: view.round + 1 }, (_, bid) => {
                    const isForbidden = forbiddenBid === bid;
                    return (
                      <button
                        key={bid}
                        type="button"
                        disabled={isForbidden}
                        className={`btn bid-btn ${isForbidden ? 'forbidden' : ''}`}
                        onClick={() =>
                          sendMessage({ type: 'submit_prediction', prediction: bid })
                        }
                        aria-label={
                          isForbidden
                            ? `Predict ${bid} tricks (forbidden because total would equal ${view.round})`
                            : `Predict ${bid} ${bid === 1 ? 'trick' : 'tricks'}`
                        }
                      >
                        {bid}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="prompt-desc">
                Predictions proceed clockwise starting left of{' '}
                <strong>{dealerPlayer?.name}</strong>.
              </p>
            )}
          </div>
        )}

        {view.phase === 'resolving_narrator' && (
          <div className="phase-prompt-card" role="region" aria-label="Unreliable Narrator">
            <h2 className="prompt-title">📜 Unreliable Narrator!</h2>
            {isMyTurn && you ? (
              <>
                <p className="prompt-desc">
                  You won the trick containing the Unreliable Narrator! You must alter
                  your prediction (currently <strong>{you.prediction ?? 0}</strong>) by +1
                  or −1:
                </p>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-arcane"
                    disabled={(you.prediction ?? 0) - 1 < 0}
                    onClick={() => sendMessage({ type: 'resolve_narrator', delta: -1 })}
                  >
                    −1 (to {(you.prediction ?? 0) - 1})
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={(you.prediction ?? 0) + 1 > view.round}
                    onClick={() => sendMessage({ type: 'resolve_narrator', delta: 1 })}
                  >
                    +1 (to {(you.prediction ?? 0) + 1})
                  </button>
                </div>
              </>
            ) : (
              <p className="prompt-desc">
                Waiting for <strong>{activePlayer?.name}</strong> to alter their
                prediction by +1 or −1...
              </p>
            )}
          </div>
        )}

        {view.phase === 'resolving_puppeteer' && (
          <div className="phase-prompt-card" role="region" aria-label="Puppeteer Card Pass">
            <h2 className="prompt-title">🎭 Puppeteer — Pass One Card Left</h2>
            {view.yourSelectedPassCardId ? (
              <p className="prompt-desc">
                ✓ Card locked in for <strong>{leftNeighbor?.name}</strong>. Waiting on{' '}
                {view.activePendingEffect?.type === 'puppeteer'
                  ? view.activePendingEffect.waitingOnPlayerIds
                      .map((id) => view.players.find((p) => p.id === id)?.name)
                      .filter(Boolean)
                      .join(', ')
                  : 'other players'}
                ...
              </p>
            ) : (
              <p className="prompt-desc">
                Tap a card in your hand below to pass face down to{' '}
                <strong>{leftNeighbor?.name ?? 'your left'}</strong>.
              </p>
            )}
          </div>
        )}

        {view.phase === 'resolving_grave_robber' && view.currentTrick && (
          <div className="phase-prompt-card" role="region" aria-label="Grave Robber Swap">
            <h2 className="prompt-title">⚰️ Grave Robber!</h2>
            {isMyTurn ? (
              <>
                <p className="prompt-desc">
                  1. Choose a card from the trick below to take • 2. Tap a card in your
                  hand to leave behind:
                </p>
                <div className="trick-cards-stage">
                  {view.currentTrick.cards.map((entry) => {
                    const isSelfRobber =
                      entry.card.id === 'grave_robber' ||
                      (view.activePendingEffect?.type === 'grave_robber' &&
                        entry.card.id === view.activePendingEffect.sourceCardId);
                    const picked = selectedRobberTrickCardId === entry.card.id;
                    return (
                      <CardView
                        key={entry.card.id}
                        card={entry.card}
                        trumpSuit={view.trumpSuit}
                        doppelgangerTarget={view.doppelgangerTarget}
                        size="small"
                        selected={picked}
                        unplayable={isSelfRobber}
                        onClick={
                          isSelfRobber
                            ? undefined
                            : () => setSelectedRobberTrickCardId(entry.card.id)
                        }
                      />
                    );
                  })}
                </div>
                {selectedRobberTrickCardId && selectedHandCardId && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      sendMessage({
                        type: 'resolve_grave_robber',
                        handCardId: selectedHandCardId,
                        trickCardId: selectedRobberTrickCardId,
                      });
                      setSelectedRobberTrickCardId(null);
                      setSelectedHandCardId(null);
                    }}
                  >
                    Confirm Swap
                  </button>
                )}
              </>
            ) : (
              <p className="prompt-desc">
                <strong>{activePlayer?.name}</strong> is exchanging a card from their hand
                with a card from the trick...
              </p>
            )}
          </div>
        )}

        {/* Round Summary View */}
        {view.phase === 'round_summary' && (
          <div className="phase-prompt-card" style={{ maxWidth: 640 }}>
            <h2 className="prompt-title">
              ✦ Round {view.round} Experience Tallied ✦
            </h2>
            <div className="score-table-wrap">
              <table className="score-table">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Cultist</th>
                    <th>Bid</th>
                    <th>Won</th>
                    <th>Round XP</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {view.players.map((p) => {
                    const latest = p.history[p.history.length - 1];
                    return (
                      <tr key={p.id}>
                        <td style={{ textAlign: 'left', fontWeight: 700 }}>
                          {p.readyForNextRound ? '✓ ' : ''}
                          {p.name}
                        </td>
                        <td>{latest?.finalPrediction ?? 0}</td>
                        <td>{latest?.tricksWon ?? 0}</td>
                        <td
                          className={
                            (latest?.delta ?? 0) >= 0 ? 'delta-pos' : 'delta-neg'
                          }
                        >
                          {latest
                            ? latest.delta >= 0
                              ? `+${latest.delta}`
                              : latest.delta
                            : '0'}
                        </td>
                        <td style={{ fontWeight: 800 }}>{p.score} XP</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
              }}
            >
              {you?.readyForNextRound ? (
                <span style={{ fontSize: '0.86rem', color: 'var(--success)' }}>
                  ✓ Waiting for remaining cultists...
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => sendMessage({ type: 'ready_next_round' })}
                >
                  Ready for Round {view.round + 1} →
                </button>
              )}

              {isHost && you?.readyForNextRound && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    sendMessage({ type: 'ready_next_round', force: true })
                  }
                >
                  Start Round {view.round + 1} Now
                </button>
              )}
            </div>
          </div>
        )}

        {/* Game Over View */}
        {view.phase === 'game_over' && (
          <div className="phase-prompt-card" style={{ maxWidth: 660 }}>
            <h2 className="prompt-title" style={{ fontSize: '1.3rem' }}>
              🏆{' '}
              {view.winnerIds
                .map((id) => view.players.find((p) => p.id === id)?.name)
                .filter(Boolean)
                .join(' & ')}{' '}
              {view.winnerIds.length > 1 ? 'Share Victory!' : 'Wins the Ritual!'}
            </h2>
            <p className="prompt-desc">
              All {view.maxRounds} rounds of the Necronomicon are complete.
            </p>

            <div className="score-table-wrap">
              <table className="score-table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th style={{ textAlign: 'left' }}>Cultist</th>
                    <th>Exact Bids</th>
                    <th>Final XP</th>
                  </tr>
                </thead>
                <tbody>
                  {[...view.players]
                    .sort((a, b) => b.score - a.score)
                    .map((p, idx) => {
                      const hits = p.history.filter((h) => h.hit).length;
                      const isWinner = view.winnerIds.includes(p.id);
                      return (
                        <tr key={p.id}>
                          <td>{isWinner ? '👑 1' : idx + 1}</td>
                          <td style={{ textAlign: 'left', fontWeight: 700 }}>
                            {p.name}
                          </td>
                          <td>
                            {hits}/{p.history.length}
                          </td>
                          <td
                            style={{
                              fontWeight: 800,
                              color: isWinner
                                ? 'var(--gold-bright)'
                                : 'var(--text-primary)',
                            }}
                          >
                            {p.score} XP
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
              <button type="button" className="btn" onClick={onOpenScorepad}>
                📜 Full Grimoire Scorepad
              </button>
              {isHost && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => sendMessage({ type: 'start_game' })}
                  >
                    ✦ Play Again
                  </button>
                  <button
                    type="button"
                    className="btn btn-arcane"
                    onClick={() => sendMessage({ type: 'return_to_lobby' })}
                  >
                    Change Rules in Lobby
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Bottom Player Dock & Hand */}
      {you && (
        <section
          className={`player-dock ${isMyTurn ? 'my-turn' : ''}`}
          aria-label="Your status and hand"
        >
          <div className="dock-info-bar">
            <div className="dock-you-stats">
              <strong style={{ color: isMyTurn ? 'var(--gold-bright)' : '#fff' }}>
                {you.name}
                {you.seatIndex === view.dealerIndex ? ' ★' : ''}
              </strong>
              <span
                className={`bid-chip ${
                  you.prediction === null
                    ? ''
                    : you.tricksWon === you.prediction
                    ? 'hit'
                    : you.tricksWon > you.prediction
                    ? 'over'
                    : ''
                }`}
              >
                {you.prediction === null
                  ? 'Bid: —'
                  : `Won ${you.tricksWon} / Bid ${you.prediction}`}
              </span>
              <span style={{ color: 'var(--text-secondary)' }}>{you.score} XP</span>
              {reactions[you.id] && <span>{reactions[you.id].emoji}</span>}
            </div>

            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--gold-bright)' }}>
              {isMyTurn && view.phase === 'playing'
                ? '✦ Your Turn — Play a Card'
                : view.phase === 'resolving_puppeteer' && !view.yourSelectedPassCardId
                ? '✦ Select 1 Card to Pass'
                : ''}
            </div>
          </div>

          {/* Selected Card Action & Info Tray */}
          {selectedCard && (
            <div className="selected-card-tray">
              <div className="selected-card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  {getCardArtworkUrl(selectedCard.kind) && (
                    <img
                      src={getCardArtworkUrl(selectedCard.kind)!}
                      alt=""
                      className="card-thumb-preview"
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ color: 'var(--gold-bright)', display: 'block' }}>
                      {formatCardName(selectedCard)}
                    </strong>
                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                      {getCardRuleSummary(selectedCard, view.doppelgangerTarget)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: 40, minWidth: 40, padding: '2px 10px', fontSize: '0.8rem' }}
                  onClick={() => setSelectedHandCardId(null)}
                  aria-label="Deselect card"
                >
                  ✕
                </button>
              </div>

              {/* Contextual play buttons when it's your turn to play */}
              {view.phase === 'playing' && isMyTurn && (() => {
                const legality = canPlayCard(
                  selectedCard,
                  view.yourHand,
                  view.currentTrick
                );
                if (!legality.allowed) {
                  return (
                    <div style={{ color: 'var(--danger)', fontSize: '0.85rem', fontWeight: 600 }}>
                      {legality.reason}
                    </div>
                  );
                }

                const reqChoice = getRequiredChoiceType(
                  selectedCard,
                  view.doppelgangerTarget
                );

                if (reqChoice === 'shoggoth') {
                  return (
                    <div className="selected-card-actions">
                      <button
                        type="button"
                        className="btn btn-arcane"
                        style={{ flex: 1 }}
                        onClick={() => {
                          sendMessage({
                            type: 'play_card',
                            cardId: selectedCard.id,
                            choice: { shoggothAs: 'necromancer' },
                          });
                          setSelectedHandCardId(null);
                        }}
                      >
                        🔮 Play as Necromancer
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ flex: 1 }}
                        onClick={() => {
                          sendMessage({
                            type: 'play_card',
                            cardId: selectedCard.id,
                            choice: { shoggothAs: 'lunatic' },
                          });
                          setSelectedHandCardId(null);
                        }}
                      >
                        🌙 Play as Lunatic
                      </button>
                    </div>
                  );
                }

                if (reqChoice === 'suit') {
                  return (
                    <div className="suit-choice-grid cols-4">
                      {SUITS.map((suit) => (
                        <button
                          key={suit}
                          type="button"
                          className={`btn btn-suit-${suit}`}
                          onClick={() => {
                            sendMessage({
                              type: 'play_card',
                              cardId: selectedCard.id,
                              choice: { chosenSuit: suit },
                            });
                            setSelectedHandCardId(null);
                          }}
                        >
                          Play as {SUIT_META[suit].symbol} {SUIT_META[suit].name}
                        </button>
                      ))}
                    </div>
                  );
                }

                return (
                  <div className="selected-card-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: '100%' }}
                      onClick={() => handlePlaySimpleCard(selectedCard)}
                    >
                      Play {formatCardName(selectedCard)}
                    </button>
                  </div>
                );
              })()}

              {/* Puppeteer Pass Confirmation */}
              {view.phase === 'resolving_puppeteer' &&
                !view.yourSelectedPassCardId && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      sendMessage({
                        type: 'submit_puppeteer_pass',
                        cardId: selectedCard.id,
                      });
                      setSelectedHandCardId(null);
                    }}
                  >
                    Pass {formatCardName(selectedCard)} to {leftNeighbor?.name ?? 'Left'}
                  </button>
                )}
            </div>
          )}

          {/* Scrollable / Fanned Card Hand */}
          {view.yourHand.length > 0 && (
            <div className="hand-scroll-track" role="group" aria-label="Your cards">
              {view.yourHand.map((card) => {
                const legality =
                  view.phase === 'playing' && isMyTurn
                    ? canPlayCard(card, view.yourHand, view.currentTrick)
                    : { allowed: true };

                const isSelected =
                  selectedHandCardId === card.id ||
                  view.yourSelectedPassCardId === card.id;

                return (
                  <CardView
                    key={card.id}
                    card={card}
                    trumpSuit={view.trumpSuit}
                    doppelgangerTarget={view.doppelgangerTarget}
                    size="hand"
                    selected={isSelected}
                    unplayable={!legality.allowed}
                    onClick={() =>
                      setSelectedHandCardId((prev) =>
                        prev === card.id ? null : card.id
                      )
                    }
                    onDoubleClick={() => {
                      if (view.phase === 'playing' && isMyTurn && legality.allowed) {
                        handlePlaySimpleCard(card);
                      }
                    }}
                  />
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
