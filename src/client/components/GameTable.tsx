import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { describeBot } from '../../shared/botPersonalities.js';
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
  SpecialCardId,
  SUITS,
} from '../../shared/types.js';
import { PlayerReactionBubble } from '../hooks/useNecronomiconSocket.js';
import { getCardArtworkUrl } from '../cardArt.js';
import { computeAwards } from '../gameStats.js';
import { useSoundEnabled } from '../sound.js';
import { CardView } from './CardView.js';
import { formatPlayedBadge, LastTrickModal } from './LastTrickModal.js';
import { RitualAwardsList, ScoreChart } from './ScoreChart.js';

interface GameTableProps {
  view: ClientGameView;
  reactions: Record<string, PlayerReactionBubble>;
  sendMessage: (msg: ClientMessage) => void;
  onOpenRules: () => void;
  onOpenScorepad: () => void;
}

const REACTION_EMOJIS = ['🔮', '🔥', '😱', '💀', '👏', '🐙'];

/**
 * Computes (x%, y%) around an oval card table where You sit at 6 o'clock (90°),
 * and seats k = 1..N-1 proceed clockwise (Left -> Top -> Right -> Bottom).
 */
function getSeatEllipseCoords(
  clockwiseOffsetFromYou: number,
  totalPlayers: number,
  rxPercent: number,
  ryPercent: number,
  cyPercent = 52
): { x: string; y: string } {
  const angleDeg = 90 + (clockwiseOffsetFromYou * 360) / totalPlayers;
  const rad = (angleDeg * Math.PI) / 180;
  const x = 50 + rxPercent * Math.cos(rad);
  const y = cyPercent + ryPercent * Math.sin(rad);
  return { x: `${x.toFixed(1)}%`, y: `${y.toFixed(1)}%` };
}

function getRelativeSeatLabel(
  offsetFromYou: number,
  totalPlayers: number,
  short = false
): string {
  if (offsetFromYou === 0) return short ? 'You' : 'Your Seat (South)';
  if (offsetFromYou === 1) return short ? '↖ Left' : '↖ Your Left';
  if (offsetFromYou === totalPlayers - 1) return short ? 'Right ↘' : 'Your Right ↘';
  const ratio = offsetFromYou / totalPlayers;
  if (Math.abs(ratio - 0.5) < 0.08) return '⬆ Across';
  return ratio < 0.5
    ? short
      ? '↖ Up-Left'
      : '↖ Upper Left'
    : short
    ? 'Up-Right ↗'
    : 'Upper Right ↗';
}

interface SweepVector {
  dx: number;
  dy: number;
  rot: number;
  durationMs: number;
}

/**
 * Smoothly glides a newly played card out from its owner's seat onto the table felt,
 * and sweeps all cards in the completed trick into the winning player's seat (or Dynamite pile).
 */
const AnimatedPlayedCard: React.FC<{
  playerId: string;
  trickRoundKey: string;
  sweep: SweepVector | null;
  children: React.ReactNode;
}> = ({ playerId, trickRoundKey, sweep, children }) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seatEl = document.querySelector(`[data-player-seat="${playerId}"]`);
    if (!seatEl) return;

    const cardRect = el.getBoundingClientRect();
    const seatRect = seatEl.getBoundingClientRect();
    if (cardRect.width === 0 || seatRect.width === 0) return;

    const rawDx =
      seatRect.left + seatRect.width / 2 - (cardRect.left + cardRect.width / 2);
    const rawDy =
      seatRect.top + seatRect.height / 2 - (cardRect.top + cardRect.height / 2);
    const startDx = Math.max(-220, Math.min(220, rawDx * 0.65));
    const startDy = Math.max(-180, Math.min(180, rawDy * 0.65));

    el.style.transition = 'none';
    el.style.transform = `translate3d(${startDx.toFixed(1)}px, ${startDy.toFixed(
      1
    )}px, 0) scale(0.76)`;
    el.style.opacity = '0.35';

    // Force reflow before starting enter transition
    void el.getBoundingClientRect();
    const raf = window.requestAnimationFrame(() => {
      if (!ref.current) return;
      ref.current.style.transition =
        'transform 290ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity 220ms ease-out';
      ref.current.style.transform = 'translate3d(0, 0, 0) scale(1)';
      ref.current.style.opacity = '1';
    });

    return () => window.cancelAnimationFrame(raf);
  }, [playerId, trickRoundKey]);

  const sweepStyle: React.CSSProperties | undefined = sweep
    ? {
        transition: `transform ${sweep.durationMs}ms cubic-bezier(0.42, 0, 0.2, 1), opacity ${sweep.durationMs}ms ease-in`,
        transform: `translate3d(${sweep.dx.toFixed(1)}px, ${sweep.dy.toFixed(
          1
        )}px, 0) scale(0.28) rotate(${sweep.rot}deg)`,
        opacity: 0.08,
      }
    : undefined;

  return (
    <div ref={ref} className="played-card-motion" style={sweepStyle}>
      {children}
    </div>
  );
};

function formatCompactCardTag(card: Card): string {
  if (card.kind === 'number' && card.suit && card.rank !== undefined) {
    return `${SUIT_META[card.suit].symbol}${card.rank}`;
  }
  switch (card.kind) {
    case 'necromancer':
      return 'Necro';
    case 'lunatic':
      return 'Lunatic';
    case 'unreliable_narrator':
      return 'Narrator';
    case 'grave_robber':
      return 'Robber';
    case 'doppelganger':
      return 'Copy';
    default:
      return formatCardName(card);
  }
}

function getCardRuleSummary(card: Card, doppelgangerTarget: Card | null): string {
  if (card.kind === 'number' && card.suit && card.rank !== undefined) {
    return `${SUIT_META[card.suit].name} suit, rank ${card.rank} (1–13). Must follow lead suit if able.`;
  }
  if (card.kind === 'necromancer') {
    return 'Unsuited — may always be played. First Necromancer wins (unless Cthulhu is played), and players after it no longer have to follow suit.';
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
  const [showLastTrick, setShowLastTrick] = useState(false);
  const [showTrumpInspector, setShowTrumpInspector] = useState(false);
  const [soundEnabled, setSoundEnabled] = useSoundEnabled();
  const [copiedLink, setCopiedLink] = useState(false);
  const [sweepVectors, setSweepVectors] = useState<Record<string, SweepVector> | null>(
    null
  );
  const [burstTargetId, setBurstTargetId] = useState<string | null>(null);
  const [showDynamiteShockwave, setShowDynamiteShockwave] = useState(false);
  const sweepStartedKeyRef = useRef<string | null>(null);

  const you = view.players.find((p) => p.id === view.youId) ?? null;
  const isHost = view.youId === view.hostId;
  const isMyTurn = Boolean(view.youId && view.activePlayerId === view.youId);
  const lastCompletedTrick = view.lastCompletedTrick ?? null;
  const gameOverAwards = useMemo(
    () => (view.phase === 'game_over' ? computeAwards(view.players) : []),
    [view.phase, view.players]
  );

  useEffect(() => {
    if (!lastCompletedTrick) {
      setShowLastTrick(false);
    }
  }, [lastCompletedTrick]);

  const offlineHumans = useMemo(() => {
    if (view.phase === 'game_over') return [];
    return view.players.filter(
      (p) => !p.isBot && (!p.connected || Boolean(p.botControlled))
    );
  }, [view.phase, view.players]);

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

  // Allow dismissing the floating card hint popover with Escape
  useEffect(() => {
    if (!selectedHandCardId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedHandCardId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedHandCardId]);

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

  const rightNeighbor = useMemo(() => {
    if (!you) return null;
    return (
      view.players[
        (you.seatIndex + view.players.length - 1) % view.players.length
      ] ?? null
    );
  }, [view.players, you]);

  const selectedCard = useMemo(
    () => view.yourHand.find((c) => c.id === selectedHandCardId) ?? null,
    [view.yourHand, selectedHandCardId]
  );

  // Trick cards the Grave Robber may take: everything except the Grave Robber itself
  const robberTakeableCards = useMemo(() => {
    const effect = view.activePendingEffect;
    if (view.phase !== 'resolving_grave_robber' || !view.currentTrick) return [];
    return view.currentTrick.cards
      .map((entry) => entry.card)
      .filter(
        (card) =>
          card.id !== 'grave_robber' &&
          !(effect?.type === 'grave_robber' && card.id === effect.sourceCardId)
      );
  }, [view.phase, view.currentTrick, view.activePendingEffect]);

  const selectedRobberTrickCard = useMemo(
    () => robberTakeableCards.find((card) => card.id === selectedRobberTrickCardId) ?? null,
    [robberTakeableCards, selectedRobberTrickCardId]
  );

  const activePlayer = useMemo(
    () => view.players.find((p) => p.id === view.activePlayerId) ?? null,
    [view.players, view.activePlayerId]
  );

  const dealerPlayer = view.players[view.dealerIndex] ?? null;

  const deepOneSwapPlayer = useMemo(() => {
    if (!view.deepOneSwap) return null;
    return (
      view.players.find((p) => p.id === view.deepOneSwap?.playerId) ?? null
    );
  }, [view.deepOneSwap, view.players]);

  const totalPredicted = view.players.reduce(
    (sum, p) => sum + (p.prediction ?? 0),
    0
  );
  const everyonePredicted = view.players.every((p) => p.prediction !== null);

  // Players ordered in exact clockwise sequential bidding order:
  // #1 (left of dealer) -> #2 -> ... -> #N (Dealer / Starting Marker bids last)
  const biddingOrderPlayers = useMemo(() => {
    const count = view.players.length;
    if (count === 0) return [];
    const ordered = [];
    for (let offset = 1; offset <= count; offset++) {
      ordered.push(view.players[(view.dealerIndex + offset) % count]);
    }
    return ordered;
  }, [view.players, view.dealerIndex]);

  // Forbidden bid for whoever is the final predictor (the dealer) so everyone can see it
  const dealerForbiddenBid = useMemo(() => {
    if (view.phase !== 'predicting') return null;
    const nonDealerPredictions = biddingOrderPlayers
      .slice(0, -1)
      .map((p) => p.prediction);
    if (nonDealerPredictions.some((pred) => pred === null)) return null;
    return getForbiddenPrediction(
      view.round,
      nonDealerPredictions,
      true,
      view.settings.enforcePredictionRestriction
    );
  }, [view.phase, view.round, view.settings.enforcePredictionRestriction, biddingOrderPlayers]);

  const forbiddenBid = isMyTurn ? dealerForbiddenBid : null;

  const displayTrick =
    view.currentTrick ??
    (view.phase === 'trick_complete' ? view.lastCompletedTrick : null);

  const trickRoundKey = displayTrick
    ? `${view.round}-${displayTrick.trickNumber}`
    : `${view.round}-0`;

  const triggerTrickSweep = useCallback(
    (durationMs: number, onAfterSweep?: () => void) => {
      if (!displayTrick) {
        onAfterSweep?.();
        return;
      }

      // Pick visible destination element: winner's seat, or visible Dynamite set-aside target
      let targetEl: Element | null = null;
      if (!displayTrick.dynamited && displayTrick.winnerId) {
        targetEl = document.querySelector(
          `[data-player-seat="${displayTrick.winnerId}"]`
        );
      } else {
        const candidates = Array.from(
          document.querySelectorAll('[data-dynamite-target="true"]')
        );
        targetEl =
          candidates.find((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          }) ?? null;
      }

      const targetRect = targetEl?.getBoundingClientRect() ?? null;
      const fallbackX = window.innerWidth * 0.15;
      const fallbackY = 40;
      const destX =
        targetRect && targetRect.width > 0
          ? targetRect.left + targetRect.width / 2
          : fallbackX;
      const destY =
        targetRect && targetRect.height > 0
          ? targetRect.top + targetRect.height / 2
          : fallbackY;

      const slotEls = Array.from(
        document.querySelectorAll('[data-trick-card-slot]')
      );
      const vectors: Record<string, SweepVector> = {};
      slotEls.forEach((slotEl, idx) => {
        const pid = slotEl.getAttribute('data-trick-card-slot');
        if (!pid) return;
        const r = slotEl.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        vectors[pid] = {
          dx: destX - cx,
          dy: destY - cy,
          rot: (idx - (slotEls.length - 1) / 2) * (displayTrick.dynamited ? 24 : 7),
          durationMs,
        };
      });

      if (displayTrick.dynamited) {
        setShowDynamiteShockwave(true);
      }
      setSweepVectors(vectors);

      window.setTimeout(() => {
        setBurstTargetId(
          displayTrick.dynamited
            ? 'dynamite'
            : displayTrick.winnerId ?? null
        );
      }, Math.round(durationMs * 0.68));

      if (onAfterSweep) {
        window.setTimeout(() => {
          onAfterSweep();
        }, durationMs);
      }
    },
    [displayTrick]
  );

  useEffect(() => {
    if (view.phase !== 'trick_complete' || !displayTrick) {
      setSweepVectors(null);
      setShowDynamiteShockwave(false);
      sweepStartedKeyRef.current = null;
      return;
    }

    const key = `${view.round}-${displayTrick.trickNumber}`;
    const autoSweepTimer = window.setTimeout(() => {
      if (sweepStartedKeyRef.current === key) return;
      sweepStartedKeyRef.current = key;
      triggerTrickSweep(720);
    }, 1600);

    return () => {
      window.clearTimeout(autoSweepTimer);
    };
  }, [view.phase, view.round, displayTrick, triggerTrickSweep]);

  useEffect(() => {
    if (!burstTargetId) return;
    const t = window.setTimeout(() => setBurstTargetId(null), 800);
    return () => window.clearTimeout(t);
  }, [burstTargetId]);

  const handleSkipTrickWait = () => {
    const key = displayTrick
      ? `${view.round}-${displayTrick.trickNumber}`
      : null;
    if (key && sweepStartedKeyRef.current !== key) {
      sweepStartedKeyRef.current = key;
      triggerTrickSweep(380, () => {
        sendMessage({ type: 'skip_trick_wait' });
      });
    } else {
      sendMessage({ type: 'skip_trick_wait' });
    }
  };

  // Exact clockwise play order (1..N) for the current or just-completed trick
  const trickTurnSlots = useMemo(() => {
    if (!displayTrick || view.players.length === 0) return [];
    const leader = view.players.find((p) => p.id === displayTrick.leaderId);
    if (!leader) return [];
    const count = view.players.length;
    const playedByPlayerId = new Map(
      displayTrick.cards.map((entry) => [entry.playerId, entry])
    );

    return Array.from({ length: count }, (_, offset) => {
      const player = view.players[(leader.seatIndex + offset) % count];
      const played = playedByPlayerId.get(player.id) ?? null;
      const isCurrent =
        view.phase === 'playing' && !played && view.activePlayerId === player.id;
      const offsetFromYou = you
        ? (player.seatIndex - you.seatIndex + count) % count
        : offset;
      // Inner card-drop ring coordinates on the desktop oval felt
      const cardCoords = getSeatEllipseCoords(
        offsetFromYou,
        count,
        count >= 5 ? 34 : 30,
        count >= 5 ? 35 : 32,
        50
      );
      return {
        order: offset + 1,
        isLead: offset === 0,
        isLast: offset === count - 1,
        player,
        played,
        isCurrent,
        cardCoords,
      };
    });
  }, [displayTrick, view.players, view.phase, view.activePlayerId, you]);

  const trickOrderByPlayerId = useMemo(() => {
    const map = new Map<string, number>();
    for (const slot of trickTurnSlots) {
      map.set(slot.player.id, slot.order);
    }
    return map;
  }, [trickTurnSlots]);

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
            style={{ minHeight: 42, cursor: 'pointer' }}
            onClick={() => setShowTrumpInspector((v) => !v)}
            aria-label="Inspect trump card and Doppelgänger target"
          >
            {view.trumpSuit ? (
              <>
                {SUIT_META[view.trumpSuit].symbol} {SUIT_META[view.trumpSuit].name}
                <span className="desktop-only-inline"> Trump</span>
              </>
            ) : view.phase === 'choosing_trump' ||
              view.phase === 'deep_one_trigger' ? (
              'Trump…'
            ) : (
              '∅ No Trump'
            )}
          </button>

          <span className="stat-pill" title="Sum of predicted tricks vs total tricks">
            <span className="desktop-only-inline">Bids: </span>
            {totalPredicted}/{view.round}
            {everyonePredicted && totalPredicted !== view.round
              ? totalPredicted > view.round
                ? ` (+${totalPredicted - view.round})`
                : ` (${totalPredicted - view.round})`
              : !everyonePredicted && view.phase === 'predicting'
              ? '…'
              : ''}
          </span>

          {(view.dynamitedTricksInRound > 0 ||
            (view.phase === 'trick_complete' && displayTrick?.dynamited)) && (
            <span
              data-dynamite-target="true"
              className={`stat-pill dynamite-pill ${
                burstTargetId === 'dynamite' ? 'dynamite-win-burst' : ''
              }`}
              title={`${view.dynamitedTricksInRound} trick(s) blown up by Dynamite and set aside (counted for nobody)`}
            >
              🧨 {view.dynamitedTricksInRound} Voided
            </span>
          )}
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
            className="icon-action-btn desktop-only-btn"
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
            {view.deepOneSwap ? (
              <div style={{ color: '#9ffcf2' }}>
                <strong>🌊 Deep One Swap:</strong>{' '}
                {view.deepOneSwap.playerId === view.youId
                  ? 'You'
                  : deepOneSwapPlayer?.name ?? 'A player'}{' '}
                received <strong>{formatCardName(view.deepOneSwap.takenCard)}</strong>
              </div>
            ) : view.trumpCardOnDeck?.kind === 'deep_one' ? (
              <div style={{ color: '#9ffcf2' }}>
                <strong>🌊 Deep One:</strong> Flipped directly from deck (nobody received a card)
              </div>
            ) : null}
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
            <button
              type="button"
              className="btn"
              disabled={!lastCompletedTrick}
              onClick={() => {
                setShowMenu(false);
                setShowLastTrick(true);
              }}
            >
              {lastCompletedTrick
                ? `↺ Last Trick (#${lastCompletedTrick.trickNumber})`
                : '↺ Last Trick'}
            </button>
            <button
              type="button"
              className={`btn ${soundEnabled ? 'btn-arcane' : ''}`}
              aria-pressed={soundEnabled}
              onClick={() => setSoundEnabled(!soundEnabled)}
            >
              {soundEnabled ? '🔊 Sound on' : '🔇 Sound off'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setShowMenu(false);
                onOpenRules();
              }}
            >
              📖 Rules &amp; Cards
            </button>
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

      {/* Offline & Bot Takeover Notices (Normal Flow at Top of Table) */}
      {offlineHumans.length > 0 && (
        <div className="offline-banner-stack" role="status" aria-live="polite">
          {offlineHumans.map((p) => {
            const botPlaying = Boolean(p.botControlled);
            const canTakeOver =
              !botPlaying &&
              !p.connected &&
              Boolean(you && !you.isBot && you.connected && p.id !== you.id) &&
              (isHost || p.id === view.hostId);

            return (
              <div
                key={p.id}
                className={`offline-banner-row ${botPlaying ? 'bot-active' : ''}`}
              >
                <span className="offline-banner-text">
                  {botPlaying ? (
                    <>
                      🤖 A bot is playing for <strong>{p.name}</strong> until they return.
                    </>
                  ) : canTakeOver ? (
                    <>
                      <strong>{p.name}</strong> is offline
                    </>
                  ) : (
                    <>
                      <strong>{p.name}</strong> is offline — waiting for the host
                    </>
                  )}
                </span>
                {canTakeOver && (
                  <button
                    type="button"
                    className="btn btn-primary offline-banner-btn"
                    onClick={() =>
                      sendMessage({ type: 'hand_seat_to_bot', playerId: p.id })
                    }
                  >
                    Let a bot play
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Tabletop Stage: True Oval Card Table on Desktop, Compact Horseshoe Felt on Mobile */}
      <div className="tabletop-stage">
        {you && leftNeighbor && rightNeighbor && opponents.length > 0 && (
          <div className="seating-caption">
            <span>
              ↖ Left: <strong>{leftNeighbor.name}</strong>
            </span>
            <span>↻ Clockwise Table</span>
            <span>
              Right: <strong>{rightNeighbor.name}</strong> ↘
            </span>
          </div>
        )}

        {/* Physical Deck & Revealed Trump Card on the Side of the Table (Desktop) */}
        <aside
          className="table-deck-widget"
          aria-label="Deck and revealed trump card"
        >
          <div className="deck-stack-visual">
            {view.remainingDeckCount > 0 && (
              <div
                className="deck-facedown-pile"
                title={`${view.remainingDeckCount} face-down cards remaining`}
              >
                {view.remainingDeckCount}
              </div>
            )}
            {view.trumpCardOnDeck && (
              <div
                style={{
                  marginLeft: view.remainingDeckCount > 0 ? -14 : 0,
                  transform: 'rotate(6deg) scale(0.82)',
                  transformOrigin: 'center',
                }}
              >
                <CardView card={view.trumpCardOnDeck} size="small" />
              </div>
            )}
          </div>
          <div style={{ fontSize: '0.76rem', lineHeight: 1.35 }}>
            <div style={{ fontWeight: 800, color: 'var(--gold-bright)' }}>
              {view.trumpSuit
                ? `${SUIT_META[view.trumpSuit].symbol} ${
                    SUIT_META[view.trumpSuit].name
                  } Trump`
                : '∅ No Trump'}
            </div>
            <div style={{ color: 'var(--text-secondary)' }}>
              {view.trumpCardOnDeck
                ? formatCardName(view.trumpCardOnDeck)
                : 'All cards dealt'}
            </div>
            <div style={{ color: 'var(--text-muted)' }}>
              Dealer: {dealerPlayer?.name ?? '—'} ★
            </div>
            {view.deepOneSwap ? (
              <div
                style={{
                  marginTop: 2,
                  color: '#9ffcf2',
                  fontWeight: 700,
                }}
                title={`${
                  deepOneSwapPlayer?.name ?? 'Player'
                } exchanged Deep One and received ${formatCardName(
                  view.deepOneSwap.takenCard
                )}`}
              >
                🌊{' '}
                {view.deepOneSwap.playerId === view.youId
                  ? 'You'
                  : deepOneSwapPlayer?.name.split(' ')[0] ?? 'Player'}{' '}
                got {formatCardName(view.deepOneSwap.takenCard)}
              </div>
            ) : view.trumpCardOnDeck?.kind === 'deep_one' ? (
              <div
                style={{
                  marginTop: 2,
                  color: 'var(--text-muted)',
                  fontSize: '0.72rem',
                }}
              >
                Flipped from deck (no swap)
              </div>
            ) : null}
            {view.dynamitedTricksInRound > 0 && (
              <div
                data-dynamite-target="true"
                className={
                  burstTargetId === 'dynamite' ? 'dynamite-win-burst' : ''
                }
                style={{
                  marginTop: 3,
                  color: '#ffb88c',
                  fontWeight: 700,
                }}
                title="Tricks exploded by Dynamite and set aside this round"
              >
                🧨 {view.dynamitedTricksInRound} Set Aside
              </div>
            )}
          </div>
        </aside>

        {/* Top-Right Trick Status & Play Order HUD on Desktop (Inline inside felt on Mobile) */}
        {displayTrick &&
          view.phase !== 'round_summary' &&
          view.phase !== 'game_over' && (
            <div className="trick-hud-group">
              <div className="arena-status-line" role="status" aria-live="polite">
                {view.phase === 'trick_complete' ? (
                  displayTrick.dynamited ? (
                    <strong style={{ color: 'var(--warning)' }}>
                      💥 Dynamite! Nobody wins Trick #{displayTrick.trickNumber} —{' '}
                      {
                        view.players.find(
                          (p) => p.id === displayTrick.wouldBeWinnerId
                        )?.name
                      }{' '}
                      leads next!
                    </strong>
                  ) : (
                    <strong style={{ color: 'var(--gold-bright)' }}>
                      ✦{' '}
                      {
                        view.players.find((p) => p.id === displayTrick.winnerId)
                          ?.name
                      }{' '}
                      wins Trick #{displayTrick.trickNumber}!
                    </strong>
                  )
                ) : displayTrick.suitLockedFree ? (
                  (() => {
                    const cthulhuPlayed = displayTrick.cards.some(
                      (c) => c.effective.kind === 'cthulhu'
                    );
                    const shogNecro = displayTrick.cards.some(
                      (c) => c.effective.shoggothMode === 'necromancer'
                    );
                    if (cthulhuPlayed) {
                      return `Trick #${displayTrick.trickNumber} • 🐙 Cthulhu in trick — Free Play (any color allowed)`;
                    }
                    if (shogNecro) {
                      return `Trick #${displayTrick.trickNumber} • Shoggoth → 🔮 Necromancer — Free Play (any color allowed)`;
                    }
                    return `Trick #${displayTrick.trickNumber} • 🔮 Necromancer in trick — Free Play (any color allowed)`;
                  })()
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
                  (() => {
                    const shogLun = displayTrick.cards.find(
                      (c) => c.effective.shoggothMode === 'lunatic'
                    );
                    return shogLun
                      ? `Trick #${displayTrick.trickNumber} • Shoggoth → 🌙 Lunatic (Open lead)`
                      : `Trick #${displayTrick.trickNumber} — Open lead (next suited card sets lead)`;
                  })()
                )}
              </div>

              {trickTurnSlots.length > 0 && (
                <div className="trick-order-bar" aria-label="Trick play order">
                  {trickTurnSlots.map((slot, idx) => {
                    const shortName =
                      slot.player.id === view.youId
                        ? 'You'
                        : slot.player.name.split(' ')[0];
                    const shogIcon =
                      slot.played?.effective.shoggothMode === 'necromancer'
                        ? ' 🔮'
                        : slot.played?.effective.shoggothMode === 'lunatic'
                        ? ' 🌙'
                        : '';
                    return (
                      <React.Fragment key={slot.player.id}>
                        {idx > 0 && (
                          <span className="trick-order-arrow" aria-hidden="true">
                            →
                          </span>
                        )}
                        <span
                          className={`trick-order-step ${
                            slot.played
                              ? 'played'
                              : slot.isCurrent
                              ? 'active'
                              : ''
                          }`}
                        >
                          {slot.order}. {shortName}
                          {shogIcon}
                          {slot.played ? ' ✓' : slot.isCurrent ? ' ●' : ''}
                        </span>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}

              {/* Explicit Table Announcement Callout Whenever Anyone Plays Shoggoth (or Chosen-Suit Special) */}
              {displayTrick.cards.some(
                (c) =>
                  c.effective.shoggothMode ||
                  c.effective.kind === 'puppeteer' ||
                  c.effective.kind === 'unreliable_narrator'
              ) && (
                <div
                  className="trick-choice-announcements"
                  role="status"
                  aria-live="polite"
                >
                  {displayTrick.cards.map((entry, cIdx) => {
                    const pName =
                      entry.playerId === view.youId
                        ? 'You'
                        : view.players.find((p) => p.id === entry.playerId)
                            ?.name ?? 'Player';
                    if (entry.effective.shoggothMode) {
                      const isNecro =
                        entry.effective.shoggothMode === 'necromancer';
                      return (
                        <span
                          key={`ann-${cIdx}`}
                          className={`choice-callout-pill ${
                            isNecro ? 'callout-necro' : 'callout-lunatic'
                          }`}
                        >
                          👁️ {pName}: Shoggoth →{' '}
                          {isNecro ? '🔮 NECROMANCER' : '🌙 LUNATIC'}
                        </span>
                      );
                    }
                    if (
                      (entry.effective.kind === 'puppeteer' ||
                        entry.effective.kind === 'unreliable_narrator') &&
                      entry.effective.suit
                    ) {
                      const sMeta = SUIT_META[entry.effective.suit];
                      const valStr =
                        entry.effective.kind === 'puppeteer' ? '7½' : '9¾';
                      return (
                        <span
                          key={`ann-${cIdx}`}
                          className={`choice-callout-pill stat-pill trump-${entry.effective.suit}`}
                        >
                          {entry.effective.kind === 'puppeteer' ? '🎭' : '📜'}{' '}
                          {pName}: {formatCardName(entry.card)} →{' '}
                          {sMeta.symbol} {sMeta.name.toUpperCase()} {valStr}
                        </span>
                      );
                    }
                    return null;
                  })}
                </div>
              )}
            </div>
          )}

        {/* Seated Opponents Placed Clockwise Around the Table Perimeter */}
        {opponents.length > 0 && (
          <section
            className={`table-seats-ring ${
              opponents.length >= 4 ? 'many-opponents' : ''
            }`}
            aria-label="Opponents seated clockwise around the table"
          >
            {opponents.map((opp, idx) => {
              const offsetFromYou = idx + 1;
              const totalPlayers = view.players.length;
              const seatCoords = getSeatEllipseCoords(
                offsetFromYou,
                totalPlayers,
                41.5,
                39.5,
                52
              );
              const posLabel = getRelativeSeatLabel(offsetFromYou, totalPlayers, false);
              const shortPosLabel = getRelativeSeatLabel(offsetFromYou, totalPlayers, true);
              const isOppTurn = view.activePlayerId === opp.id;
              const isDealer = opp.seatIndex === view.dealerIndex;

              const trickOrder = trickOrderByPlayerId.get(opp.id);
              const showPlayOrder =
                trickOrder !== undefined &&
                view.phase !== 'predicting' &&
                view.phase !== 'choosing_trump' &&
                view.phase !== 'deep_one_trigger' &&
                view.phase !== 'round_summary' &&
                view.phase !== 'game_over';

              const bidOrderIdx = biddingOrderPlayers.findIndex(
                (bp) => bp.id === opp.id
              );

              const bidStateClass =
                opp.prediction === null
                  ? ''
                  : opp.tricksWon === opp.prediction
                  ? 'hit'
                  : opp.tricksWon > opp.prediction
                  ? 'over'
                  : '';
              const reaction = reactions[opp.id];
              const visibleCardBacks = Math.min(opp.handCount, 8);

              return (
                <div
                  key={opp.id}
                  data-player-seat={opp.id}
                  className={`player-seat-card ${isOppTurn ? 'active-turn' : ''} ${
                    burstTargetId === opp.id ? 'seat-win-burst' : ''
                  }`}
                  style={
                    {
                      '--seat-x': seatCoords.x,
                      '--seat-y': seatCoords.y,
                    } as React.CSSProperties
                  }
                >
                  {reaction && (
                    <div className="reaction-bubble" aria-live="polite">
                      {reaction.emoji}
                    </div>
                  )}
                  <div className="seat-position-row">
                    <span className="seat-pos-tag">
                      <span className="desktop-only-inline">{posLabel}</span>
                      <span className="mobile-only-inline">{shortPosLabel}</span>
                    </span>
                    {showPlayOrder ? (
                      <span
                        className={`seat-order-tag ${isOppTurn ? 'is-now' : ''}`}
                        title={`Plays #${trickOrder} in this trick`}
                      >
                        <span className="desktop-only-inline">
                          {trickOrder === 1
                            ? '1st Lead'
                            : trickOrder === totalPlayers
                            ? `${trickOrder}th Last`
                            : `Plays #${trickOrder}`}
                        </span>
                        <span className="mobile-only-inline">
                          {trickOrder === 1
                            ? '1st'
                            : trickOrder === totalPlayers
                            ? 'Last'
                            : `#${trickOrder}`}
                        </span>
                      </span>
                    ) : view.phase === 'predicting' && bidOrderIdx !== -1 ? (
                      <span
                        className={`seat-order-tag ${isOppTurn ? 'is-now' : ''}`}
                      >
                        <span className="desktop-only-inline">
                          {bidOrderIdx === totalPlayers - 1
                            ? 'Bids Last'
                            : `Bids #${bidOrderIdx + 1}`}
                        </span>
                        <span className="mobile-only-inline">
                          {bidOrderIdx === totalPlayers - 1
                            ? 'Last'
                            : `#${bidOrderIdx + 1}`}
                        </span>
                      </span>
                    ) : null}
                  </div>
                  <div className="seat-top-line">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        minWidth: 0,
                      }}
                    >
                      <span
                        className={`status-dot ${
                          opp.connected ? 'online' : 'offline'
                        }`}
                      />
                      <span
                        className="seat-name"
                        title={
                          opp.isBot
                            ? `${opp.name}, ${describeBot(opp)}`
                            : opp.botControlled
                            ? `${opp.name} — Bot playing until they return`
                            : opp.name
                        }
                      >
                        {opp.name}
                      </span>
                      {opp.botControlled && (
                        <span
                          className="bot-takeover-badge"
                          title="A bot is playing for this player until they return"
                        >
                          🤖
                          <span className="desktop-only-inline"> Bot</span>
                        </span>
                      )}
                    </div>
                    {isDealer && (
                      <span
                        title="Starting Marker (Dealer — Bids Last)"
                        style={{
                          color: 'var(--gold-bright)',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}
                      >
                        ★<span className="desktop-only-inline"> Dealer</span>
                      </span>
                    )}
                  </div>
                  <div className="seat-bottom-line">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'nowrap' }}>
                      <span className={`bid-chip ${bidStateClass}`}>
                        {opp.prediction === null ? (
                          view.phase === 'predicting' && isOppTurn ? (
                            'Bid…'
                          ) : (
                            '—'
                          )
                        ) : view.phase === 'predicting' ? (
                          `Bid ${opp.prediction}`
                        ) : (
                          <>
                            <span className="desktop-only-inline">
                              Bid {opp.prediction} • Won {opp.tricksWon}
                            </span>
                            <span className="mobile-only-inline">
                              {opp.tricksWon}/{opp.prediction}
                            </span>
                          </>
                        )}
                      </span>
                      {(opp.dynamitedWins ?? 0) > 0 && (
                        <span
                          className="dynamite-tally-chip"
                          title={`Would have won ${opp.dynamitedWins} trick(s) blown up by Dynamite (0 pts, led next)`}
                        >
                          🧨{opp.dynamitedWins}
                        </span>
                      )}
                      {view.deepOneSwap?.playerId === opp.id && (
                        <span
                          className="deep-one-seat-chip"
                          title={`${opp.name} exchanged Deep One and received ${formatCardName(
                            view.deepOneSwap.takenCard
                          )}`}
                        >
                          🌊
                          <span className="desktop-only-inline">
                            Got {formatCardName(view.deepOneSwap.takenCard)}
                          </span>
                          <span className="mobile-only-inline">
                            {formatCompactCardTag(view.deepOneSwap.takenCard)}
                          </span>
                        </span>
                      )}
                    </div>
                    <span style={{ whiteSpace: 'nowrap' }}>
                      {opp.score}
                      <span className="desktop-only-inline"> XP</span> • 🂠
                      {opp.handCount}
                    </span>
                  </div>
                  {visibleCardBacks > 0 && (
                    <div className="mini-hand-fan" aria-hidden="true">
                      {Array.from({ length: visibleCardBacks }, (_, bIdx) => {
                        const mid = (visibleCardBacks - 1) / 2;
                        const deg = (bIdx - mid) * 4;
                        return (
                          <span
                            key={bIdx}
                            className="mini-card-back"
                            style={{ transform: `rotate(${deg}deg)` }}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* Center Oval Felt Table Surface */}
        <main
          className={`oval-felt-surface ${
            view.phase === 'game_over' ? 'is-game-over' : ''
          }`}
          onClick={(e) => {
            if (e.target === e.currentTarget && selectedHandCardId) {
              setSelectedHandCardId(null);
            }
          }}
        >
          {/* Subtle Clockwise Arcane Table Compass Watermark */}
          <svg
            className="felt-watermark-svg"
            viewBox="0 0 200 200"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <circle cx="100" cy="100" r="88" stroke="#f2cf7e" strokeWidth="1.2" strokeDasharray="5 4" />
            <circle cx="100" cy="100" r="62" stroke="#f2cf7e" strokeWidth="0.9" />
            <polygon points="100,24 114,86 176,100 114,114 100,176 86,114 24,100 86,86" stroke="#f2cf7e" strokeWidth="1" />
            {/* Clockwise directional arrowheads around the ring */}
            <path d="M96 9 L105 12 L97 16" stroke="#f2cf7e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M191 96 L188 105 L184 97" stroke="#f2cf7e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M104 191 L95 188 L103 184" stroke="#f2cf7e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M9 104 L12 95 L16 103" stroke="#f2cf7e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>

          <div className="center-arena-content">
            {/* Active or Just-Completed Trick */}
            {displayTrick &&
              view.phase !== 'round_summary' &&
              view.phase !== 'game_over' && (
                <>
                      {/* Ordered Card Slots (1..N): Spatially Positioned in Front of Each Seat on Desktop! */}
                  <div className="trick-cards-stage spatial-trick-ring">
                    {showDynamiteShockwave && (
                      <div className="dynamite-shockwave-ring" aria-hidden="true" />
                    )}
                    {trickTurnSlots.map((slot) => {
                      const slotCardSize =
                        view.players.length >= 5 ? 'small' : 'table';
                      const ownerLabel =
                        slot.player.id === view.youId
                          ? `${slot.order}. You`
                          : `${slot.order}. ${slot.player.name}`;
                      const slotStyle = {
                        '--card-x': slot.cardCoords.x,
                        '--card-y': slot.cardCoords.y,
                      } as React.CSSProperties;

                      if (slot.played) {
                        const rawBadge = formatPlayedBadge(slot.played);
                        const isWinning =
                          view.phase === 'trick_complete' &&
                          !displayTrick.dynamited &&
                          displayTrick.winnerId === slot.player.id;
                        const isDynamiteWouldBeWinner =
                          view.phase === 'trick_complete' &&
                          displayTrick.dynamited &&
                          displayTrick.wouldBeWinnerId === slot.player.id;
                        const badge = isWinning
                          ? `👑 Winner${rawBadge ? ` • ${rawBadge}` : ''}`
                          : isDynamiteWouldBeWinner
                          ? `⚡ Leads Next (0 pts)`
                          : rawBadge;
                        const badgeClass =
                          slot.played.effective.shoggothMode === 'necromancer'
                            ? 'badge-necro'
                            : slot.played.effective.shoggothMode === 'lunatic'
                            ? 'badge-lunatic'
                            : '';
                        const sweep = sweepVectors?.[slot.player.id] ?? null;

                        return (
                          <div
                            key={slot.player.id}
                            data-trick-card-slot={slot.player.id}
                            className={`played-slot ${sweep ? 'sweeping' : ''}`}
                            style={slotStyle}
                          >
                            <span className="played-slot-owner">{ownerLabel}</span>
                            <AnimatedPlayedCard
                              playerId={slot.player.id}
                              trickRoundKey={trickRoundKey}
                              sweep={sweep}
                            >
                              <CardView
                                card={slot.played.card}
                                trumpSuit={view.trumpSuit}
                                doppelgangerTarget={view.doppelgangerTarget}
                                playedEffective={slot.played.effective}
                                size={slotCardSize}
                                winner={isWinning}
                              />
                            </AnimatedPlayedCard>
                            {badge && (
                              <span className={`played-slot-badge ${badgeClass}`}>
                                {badge}
                              </span>
                            )}
                          </div>
                        );
                      }

                  return (
                    <div
                      key={slot.player.id}
                      className="played-slot"
                      style={slotStyle}
                    >
                      <span className="played-slot-owner">{ownerLabel}</span>
                      <div
                        className={`empty-trick-slot size-${slotCardSize} ${
                          slot.isCurrent ? 'active-slot' : ''
                        }`}
                        aria-label={`${ownerLabel} ${
                          slot.isCurrent ? 'playing now' : 'upcoming'
                        }`}
                      >
                        <span className="empty-slot-num">#{slot.order}</span>
                        <span className="empty-slot-status">
                          {slot.isCurrent
                            ? slot.player.id === view.youId
                              ? 'Your Turn'
                              : 'Playing…'
                            : slot.isLead
                            ? 'Leads'
                            : slot.isLast
                            ? 'Plays Last'
                            : 'Waiting'}
                        </span>
                      </div>
                    </div>
                  );
                })}

                <div className="spatial-trick-center-hub">
                  {view.phase === 'trick_complete' ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleSkipTrickWait}
                    >
                      Continue →
                    </button>
                  ) : displayTrick.suitLockedFree ? (
                    <span
                      className="stat-pill"
                      style={{
                        fontSize: '0.76rem',
                        padding: '4px 10px',
                        borderColor: 'var(--arcane-border)',
                        color: 'var(--arcane-accent)',
                      }}
                    >
                      🔓 Free Play
                    </span>
                  ) : displayTrick.leadSuit ? (
                    <span
                      className={`stat-pill trump-${displayTrick.leadSuit}`}
                      style={{ fontSize: '0.78rem', padding: '4px 10px' }}
                    >
                      Lead: {SUIT_META[displayTrick.leadSuit].symbol}{' '}
                      {SUIT_META[displayTrick.leadSuit].name}
                    </span>
                  ) : null}
                </div>
              </div>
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

        {view.phase === 'deep_one_trigger' && (() => {
          const takenCard =
            view.deepOneSwap?.takenCard ?? view.doppelgangerTarget;
          const holderName = isMyTurn
            ? 'You'
            : activePlayer?.name ?? deepOneSwapPlayer?.name ?? 'Player';

          return (
            <div className="phase-prompt-card" role="region" aria-label="Deep One Trump Choice">
              <h2 className="prompt-title">🌊 The Deep One Rises!</h2>

              {/* Visual Card Exchange Shown to Every Player at the Table */}
              {takenCard && (
                <div className="deep-one-swap-showcase">
                  <div className="deep-one-swap-col">
                    <CardView
                      card={{ id: 'deep_one', kind: 'deep_one' }}
                      size="small"
                    />
                    <span>Placed on deck</span>
                  </div>
                  <span
                    style={{
                      fontSize: '1.3rem',
                      fontWeight: 800,
                      color: '#6df7ea',
                    }}
                    aria-hidden="true"
                  >
                    ⇄
                  </span>
                  <div className="deep-one-swap-col">
                    <CardView card={takenCard} size="small" />
                    <strong style={{ color: '#9ffcf2' }}>
                      → {holderName}
                    </strong>
                  </div>
                </div>
              )}

              {isMyTurn ? (
                <>
                  <p className="prompt-desc">
                    Your <strong>Deep One</strong> was exchanged for{' '}
                    <strong style={{ color: '#9ffcf2' }}>
                      {takenCard ? formatCardName(takenCard) : 'the trump card'}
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
                  <strong>{holderName}</strong> exchanged <strong>Deep One</strong> and
                  received{' '}
                  <strong style={{ color: '#9ffcf2' }}>
                    {takenCard ? formatCardName(takenCard) : 'the revealed trump card'}
                  </strong>{' '}
                  into their hand! Waiting for {holderName} to choose trumps…
                </p>
              )}
            </div>
          );
        })()}

        {view.phase === 'predicting' && (
          <div className="phase-prompt-card" role="region" aria-label="Trick Prediction">
            <div className="bidding-header-row">
              <h2 className="prompt-title">
                {isMyTurn
                  ? `Your Bid — Round ${view.round}`
                  : `Bidding — Round ${view.round}`}
              </h2>
              <span
                className={`stat-pill ${
                  view.trumpSuit ? `trump-${view.trumpSuit}` : ''
                }`}
                title={
                  view.trumpCardOnDeck
                    ? `Deck card: ${formatCardName(view.trumpCardOnDeck)}`
                    : 'All cards dealt'
                }
              >
                {view.trumpSuit
                  ? `${SUIT_META[view.trumpSuit].symbol} ${
                      SUIT_META[view.trumpSuit].name
                    } Trump`
                  : '∅ No Trump'}
              </span>
            </div>

            {/* Public Deep One Swap Reminder Banner While Players Bid */}
            {view.deepOneSwap ? (
              <div className="deep-one-bidding-banner">
                <span>
                  🌊{' '}
                  <strong>
                    {view.deepOneSwap.playerId === view.youId
                      ? 'You'
                      : deepOneSwapPlayer?.name ?? 'A player'}
                  </strong>{' '}
                  swapped Deep One → got{' '}
                  <strong style={{ color: '#fff' }}>
                    {formatCardName(view.deepOneSwap.takenCard)}
                  </strong>
                </span>
                <span style={{ fontSize: '0.74rem', opacity: 0.9 }}>
                  {view.trumpSuit
                    ? `Chose ${SUIT_META[view.trumpSuit].name}`
                    : 'Chose No Trumps'}
                </span>
              </div>
            ) : view.trumpCardOnDeck?.kind === 'deep_one' ? (
              <div className="deep-one-bidding-banner">
                <span>
                  🌊 <strong>Deep One</strong> flipped from deck (nobody received a card)
                </span>
                <span style={{ fontSize: '0.74rem', opacity: 0.9 }}>
                  {dealerPlayer?.name} chose trumps
                </span>
              </div>
            ) : null}

            {/* Clockwise Sequential Bidding Order (#1 Left of Dealer -> Last: Dealer) */}
            <ol className="bidding-order-list" aria-label="Sequential bidding order">
              {biddingOrderPlayers.map((p, idx) => {
                const isLastDealer = idx === biddingOrderPlayers.length - 1;
                const isCurrentBidder = p.id === view.activePlayerId;
                const hasBid = p.prediction !== null;
                const isYouRow = p.id === view.youId;
                const rowState = hasBid
                  ? 'done'
                  : isCurrentBidder
                  ? 'current'
                  : 'upcoming';

                return (
                  <li key={p.id} className={`bidding-row ${rowState}`}>
                    <div className="bidding-row-left">
                      <span className="bidding-order-num">{idx + 1}</span>
                      <span className="bidding-player-name">{p.name}</span>
                      {p.botControlled && (
                        <span
                          className="bidding-role-tag bot-takeover-tag"
                          title="A bot is playing for this player until they return"
                        >
                          🤖 Bot
                        </span>
                      )}
                      {isYouRow && (
                        <span className="bidding-role-tag you-tag">You</span>
                      )}
                      {isLastDealer && (
                        <span
                          className="bidding-role-tag dealer-tag"
                          title="Holds the Starting Marker and bids last"
                        >
                          ★ Dealer
                        </span>
                      )}
                    </div>

                    <div className="bidding-row-right">
                      {hasBid ? (
                        <>
                          {p.prediction! > 0 && p.prediction! <= 8 && (
                            <span className="bidding-chips-pips" aria-hidden="true">
                              {Array.from({ length: p.prediction! }, (_, pipIdx) => (
                                <span key={pipIdx} className="prediction-pip" />
                              ))}
                            </span>
                          )}
                          <span
                            className={`bidding-value-pill ${
                              p.prediction === 0 ? 'zero' : ''
                            }`}
                          >
                            Bid {p.prediction}
                          </span>
                        </>
                      ) : isCurrentBidder ? (
                        <span className="bidding-status-active">
                          {isYouRow ? '👉 Your bid' : '⏳ Bidding…'}
                        </span>
                      ) : (
                        <span className="bidding-status-waiting">
                          {isLastDealer ? 'Bids last' : 'Waiting'}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            {/* Running Total & Dealer Restriction Summary */}
            <div className="bidding-summary-bar">
              <span>
                Total bid so far: <strong style={{ color: '#fff' }}>{totalPredicted}</strong>{' '}
                / <strong>{view.round}</strong> {view.round === 1 ? 'trick' : 'tricks'}
              </span>
              {dealerForbiddenBid !== null ? (
                <span style={{ color: 'var(--warning)', fontWeight: 700 }}>
                  {isMyTurn
                    ? `★ Cannot bid ${dealerForbiddenBid} (sum ≠ ${view.round})`
                    : `★ ${dealerPlayer?.name} cannot bid ${dealerForbiddenBid}`}
                </span>
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>
                  {view.settings.enforcePredictionRestriction
                    ? `Total cannot equal ${view.round}`
                    : 'No bid restriction'}
                </span>
              )}
            </div>

            {isMyTurn && (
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
                  hand to leave behind, then confirm the swap:
                </p>
                <div className="trick-cards-stage">
                  {view.currentTrick.cards.map((entry) => {
                    const isSelfRobber = !robberTakeableCards.some(
                      (card) => card.id === entry.card.id
                    );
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
                {/* The swap is confirmed in the selected-card tray: that tray floats over the
                    bottom of this panel, so a button here would sit hidden behind it. */}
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
                          {p.botControlled && (
                            <span
                              className="bot-takeover-badge"
                              style={{ marginLeft: 5 }}
                              title="A bot is playing for this player until they return"
                            >
                              🤖
                            </span>
                          )}
                        </td>
                        <td>{latest?.finalPrediction ?? 0}</td>
                        <td>
                          {latest?.tricksWon ?? 0}
                          {(latest?.dynamitedWins ?? 0) > 0 && (
                            <span
                              className="dynamite-tally-chip"
                              style={{ marginLeft: 5 }}
                              title={`Would have won ${latest?.dynamitedWins} trick(s) blown up by Dynamite`}
                            >
                              🧨×{latest?.dynamitedWins}
                            </span>
                          )}
                        </td>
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
          <div className="phase-prompt-card game-over-card" style={{ maxWidth: 660 }}>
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

            <div className="game-over-actions">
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

            {/* Below the buttons, so Play Again needs no scrolling on a phone */}
            <RitualAwardsList awards={gameOverAwards} players={view.players} />

            <ScoreChart players={view.players} />
          </div>
        )}
          </div>
        </main>
      </div>

      {/* Bottom Player Dock & Hand */}
      {you && (
        <section
          data-player-seat={you.id}
          className={`player-dock ${isMyTurn ? 'my-turn' : ''} ${
            burstTargetId === you.id ? 'seat-win-burst' : ''
          }`}
          aria-label="Your status and hand"
        >
          <div className="dock-info-bar">
            <div className="dock-you-stats">
              <strong style={{ color: isMyTurn ? 'var(--gold-bright)' : '#fff' }}>
                {you.name} (You)
                {you.seatIndex === view.dealerIndex ? ' ★' : ''}
              </strong>
              {trickOrderByPlayerId.has(you.id) &&
                view.phase === 'playing' && (
                  <span
                    className={`seat-order-tag ${isMyTurn ? 'is-now' : ''}`}
                    style={{ fontSize: '0.75rem', padding: '1px 7px' }}
                  >
                    {trickOrderByPlayerId.get(you.id) === 1
                      ? '1st Lead'
                      : trickOrderByPlayerId.get(you.id) === view.players.length
                      ? `${trickOrderByPlayerId.get(you.id)}th Last`
                      : `Plays #${trickOrderByPlayerId.get(you.id)}`}
                  </span>
                )}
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
                  ? view.phase === 'predicting' && isMyTurn
                    ? 'Your Bid…'
                    : 'Bid: —'
                  : view.phase === 'predicting'
                  ? `Bid: ${you.prediction}`
                  : `Bid ${you.prediction} • Won ${you.tricksWon}`}
              </span>
              {(you.dynamitedWins ?? 0) > 0 && (
                <span
                  className="dynamite-tally-chip"
                  title={`You would have won ${you.dynamitedWins} trick(s) blown up by Dynamite (0 pts, led next)`}
                >
                  🧨×{you.dynamitedWins}
                </span>
              )}
              {view.deepOneSwap?.playerId === you.id && (
                <span
                  className="deep-one-seat-chip"
                  title={`You exchanged Deep One and received ${formatCardName(
                    view.deepOneSwap.takenCard
                  )}`}
                >
                  🌊 Got {formatCardName(view.deepOneSwap.takenCard)}
                </span>
              )}
              <span style={{ color: 'var(--text-secondary)' }}>{you.score} XP</span>
              {reactions[you.id] && <span>{reactions[you.id].emoji}</span>}
            </div>

            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--gold-bright)', display: 'flex', alignItems: 'center', gap: 10 }}>
              {leftNeighbor && rightNeighbor && (
                <span
                  className="desktop-only-inline"
                  style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}
                >
                  ↖ Next: <strong style={{ color: 'var(--text-secondary)' }}>{leftNeighbor.name}</strong>
                </span>
              )}
              <span>
                {isMyTurn && view.phase === 'playing'
                  ? '✦ Your Turn — Play a Card'
                  : view.phase === 'resolving_puppeteer' && !view.yourSelectedPassCardId
                  ? '✦ Select 1 Card to Pass'
                  : ''}
              </span>
            </div>
          </div>

          {/* Floating Selected Card Hint & Action Popover (Never resizes table!) */}
          {selectedCard && (() => {
            const legality =
              view.phase === 'playing' && isMyTurn
                ? canPlayCard(selectedCard, view.yourHand, view.currentTrick)
                : { allowed: true };
            const reqChoice =
              view.phase === 'playing' && isMyTurn && legality.allowed
                ? getRequiredChoiceType(selectedCard, view.doppelgangerTarget)
                : null;
            const useCompactSingleRow = reqChoice === null;

            return (
              <div
                className={`selected-card-tray ${
                  useCompactSingleRow ? 'inline-desktop-action' : ''
                }`}
              >
                <div className="selected-card-main-row">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      minWidth: 0,
                    }}
                  >
                    {getCardArtworkUrl(selectedCard.kind) && (
                      <img
                        src={getCardArtworkUrl(selectedCard.kind)!}
                        alt=""
                        className="card-thumb-preview"
                        style={{ width: 42, height: 56 }}
                      />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <strong
                        style={{
                          color: 'var(--gold-bright)',
                          display: 'block',
                          fontSize: '0.9rem',
                        }}
                      >
                        {formatCardName(selectedCard)}
                      </strong>
                      <span
                        style={{
                          color: 'var(--text-secondary)',
                          fontSize: '0.8rem',
                          display: 'block',
                        }}
                      >
                        {getCardRuleSummary(selectedCard, view.doppelgangerTarget)}
                      </span>
                      {view.phase === 'playing' &&
                        isMyTurn &&
                        !legality.allowed && (
                          <span
                            style={{
                              color: 'var(--danger)',
                              fontSize: '0.82rem',
                              fontWeight: 700,
                              display: 'block',
                              marginTop: 2,
                            }}
                          >
                            {legality.reason}
                          </span>
                        )}
                    </div>
                  </div>

                  {!useCompactSingleRow && (
                    <button
                      type="button"
                      className="btn"
                      style={{
                        minHeight: 40,
                        minWidth: 40,
                        padding: '2px 10px',
                        fontSize: '0.8rem',
                      }}
                      onClick={() => setSelectedHandCardId(null)}
                      aria-label="Deselect card"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Single-row inline actions (normal card play, Puppeteer pass, or close) */}
                {useCompactSingleRow && (
                  <div className="selected-card-inline-cta">
                    {view.phase === 'playing' &&
                      isMyTurn &&
                      legality.allowed && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ flex: 1, whiteSpace: 'nowrap' }}
                          onClick={() => handlePlaySimpleCard(selectedCard)}
                        >
                          Play {formatCardName(selectedCard)}
                        </button>
                      )}

                    {view.phase === 'resolving_puppeteer' &&
                      !view.yourSelectedPassCardId && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ flex: 1, whiteSpace: 'nowrap' }}
                          onClick={() => {
                            sendMessage({
                              type: 'submit_puppeteer_pass',
                              cardId: selectedCard.id,
                            });
                            setSelectedHandCardId(null);
                          }}
                        >
                          Pass to {leftNeighbor?.name ?? 'Left'}
                        </button>
                      )}

                    {view.phase === 'resolving_grave_robber' &&
                      isMyTurn &&
                      (selectedRobberTrickCard ? (
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ flex: 1, whiteSpace: 'nowrap' }}
                          onClick={() => {
                            sendMessage({
                              type: 'resolve_grave_robber',
                              handCardId: selectedCard.id,
                              trickCardId: selectedRobberTrickCard.id,
                            });
                            setSelectedRobberTrickCardId(null);
                            setSelectedHandCardId(null);
                          }}
                        >
                          Swap for {formatCardName(selectedRobberTrickCard)}
                        </button>
                      ) : (
                        // The tray can cover the trick cards in the panel above, so offer
                        // the same choice here.
                        <div
                          role="group"
                          aria-label="Trick card to take"
                          style={{
                            flex: 1,
                            minWidth: 0,
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <span
                            style={{
                              fontSize: '0.8rem',
                              fontWeight: 700,
                              color: 'var(--gold-bright)',
                            }}
                          >
                            Take:
                          </span>
                          {robberTakeableCards.map((card) => (
                            <button
                              key={card.id}
                              type="button"
                              className="btn"
                              style={{ minHeight: 40, padding: '2px 10px', fontSize: '0.8rem' }}
                              onClick={() => setSelectedRobberTrickCardId(card.id)}
                            >
                              {formatCardName(card)}
                            </button>
                          ))}
                        </div>
                      ))}

                    <button
                      type="button"
                      className="btn"
                      style={{
                        minHeight: 48,
                        minWidth: 48,
                        padding: '2px 12px',
                        fontSize: '0.85rem',
                      }}
                      onClick={() => setSelectedHandCardId(null)}
                      aria-label="Deselect card"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* Multi-choice actions for Shoggoth or Puppeteer / Unreliable Narrator */}
                {reqChoice === 'shoggoth' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 800,
                        color: 'var(--gold-bright)',
                        letterSpacing: '0.02em',
                      }}
                    >
                      👁️ Choose which form Shoggoth takes for this trick:
                    </div>
                    <div className="shoggoth-choice-grid">
                      <button
                        type="button"
                        className="shoggoth-choice-card choice-necro"
                        onClick={() => {
                          sendMessage({
                            type: 'play_card',
                            cardId: selectedCard.id,
                            choice: { shoggothAs: 'necromancer' },
                          });
                          setSelectedHandCardId(null);
                        }}
                      >
                        <img
                          src="/cards/necromancer.webp"
                          alt=""
                          className="shoggoth-choice-thumb"
                        />
                        <div className="shoggoth-choice-text">
                          <span className="shoggoth-choice-title">
                            🔮 Necromancer
                          </span>
                          <span className="shoggoth-choice-sub">
                            Wins trick • Beats trumps &amp; numbers
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="shoggoth-choice-card choice-lunatic"
                        onClick={() => {
                          sendMessage({
                            type: 'play_card',
                            cardId: selectedCard.id,
                            choice: { shoggothAs: 'lunatic' },
                          });
                          setSelectedHandCardId(null);
                        }}
                      >
                        <img
                          src="/cards/lunatic.webp"
                          alt=""
                          className="shoggoth-choice-thumb"
                        />
                        <div className="shoggoth-choice-text">
                          <span className="shoggoth-choice-title">
                            🌙 Lunatic
                          </span>
                          <span className="shoggoth-choice-sub">
                            Ducks trick • Loses to all numbers
                          </span>
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                {reqChoice === 'suit' && (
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
                )}
              </div>
            );
          })()}

          {/* Scrollable / Fanned Card Hand (Constant min-height so table never shifts) */}
          <div className="hand-scroll-track" role="group" aria-label="Your cards">
            {view.yourHand.length === 0 ? (
              <div className="empty-hand-placeholder">
                {view.phase === 'round_summary' || view.phase === 'game_over'
                  ? 'Round complete'
                  : 'All cards played for this round'}
              </div>
            ) : (
              view.yourHand.map((card) => {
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
                        const choiceNeeded = getRequiredChoiceType(
                          card,
                          view.doppelgangerTarget
                        );
                        if (choiceNeeded !== null) {
                          setSelectedHandCardId(card.id);
                        } else {
                          handlePlaySimpleCard(card);
                        }
                      }
                    }}
                  />
                );
              })
            )}
          </div>
        </section>
      )}

      {showLastTrick && lastCompletedTrick && (
        <LastTrickModal
          trick={lastCompletedTrick}
          players={view.players}
          youId={view.youId}
          trumpSuit={view.trumpSuit}
          doppelgangerTarget={view.doppelgangerTarget}
          onClose={() => setShowLastTrick(false)}
        />
      )}
    </div>
  );
};
