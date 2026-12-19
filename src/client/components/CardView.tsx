import React from 'react';
import { formatCardName, SPECIAL_CARD_META, SUIT_META } from '../../shared/cards.js';
import { Card, EffectiveCardProps, SpecialCardId, Suit } from '../../shared/types.js';
import { getCardArtworkUrl, getCardFrameAccent } from '../cardArt.js';
import { CardFrameSvg, SuitCrestSvg } from './CardArtSvg.js';

interface CardViewProps {
  card: Card;
  trumpSuit?: Suit | null;
  doppelgangerTarget?: Card | null;
  /** Passed when rendered on the trick table so chosen modes/suits visibly transform the card */
  playedEffective?: EffectiveCardProps;
  size?: 'hand' | 'table' | 'small';
  selected?: boolean;
  unplayable?: boolean;
  winner?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  subtitleOverride?: string;
}

interface CardVisualConfig {
  themeClass: string;
  cornerText: string;
  label: string;
  artworkOverride?: string | null;
  suitCrestOverride?: { suit: Suit; rank: number } | null;
  originThumbUrl?: string | null;
  modeRibbon?: { text: string; variant: 'necro' | 'lunatic' | Suit };
  effectiveSuitForFrame?: Suit;
}

function getCardVisuals(
  card: Card,
  doppelgangerTarget?: Card | null,
  playedEffective?: EffectiveCardProps
): CardVisualConfig {
  const isDoppel = card.kind === 'doppelganger';
  const originThumb =
    card.kind === 'shoggoth'
      ? '/cards/shoggoth.webp'
      : isDoppel
      ? '/cards/doppelganger.webp'
      : null;

  // 1. Shoggoth (or Doppelgänger copying Shoggoth) played onto the table:
  //    Visibly shapeshift artwork + border + ribbon into Necromancer vs Lunatic!
  if (playedEffective?.shoggothMode) {
    const isNecro = playedEffective.shoggothMode === 'necromancer';
    return {
      themeClass: isNecro ? 'theme-shoggoth-necro' : 'theme-shoggoth-lunatic',
      cornerText: isNecro ? '🔮N' : '🌙L',
      label: isNecro ? 'Shoggoth: Necro' : 'Shoggoth: Lunatic',
      artworkOverride: isNecro ? '/cards/necromancer.webp' : '/cards/lunatic.webp',
      originThumbUrl: originThumb,
      modeRibbon: {
        text: isNecro ? '🔮 NECROMANCER' : '🌙 LUNATIC',
        variant: isNecro ? 'necro' : 'lunatic',
      },
    };
  }

  // 2. Puppeteer / Unreliable Narrator (or Doppelgänger copying them) played with a chosen suit:
  if (
    playedEffective &&
    (playedEffective.kind === 'puppeteer' ||
      playedEffective.kind === 'unreliable_narrator') &&
    playedEffective.suit
  ) {
    const sMeta = SUIT_META[playedEffective.suit];
    const valStr = playedEffective.kind === 'puppeteer' ? '7½' : '9¾';
    const baseLabel =
      playedEffective.kind === 'puppeteer' ? 'Puppeteer' : 'Narrator';
    const artKey =
      playedEffective.kind === 'puppeteer' ? 'puppeteer' : 'unreliable_narrator';
    return {
      themeClass: `suit-${playedEffective.suit}`,
      cornerText: `${valStr}${sMeta.symbol}`,
      label: `${baseLabel} (${sMeta.shortLabel})`,
      artworkOverride: `/cards/${artKey}.webp`,
      originThumbUrl: isDoppel ? '/cards/doppelganger.webp' : null,
      modeRibbon: {
        text: `${sMeta.symbol} ${sMeta.name.toUpperCase()} ${valStr}`,
        variant: playedEffective.suit,
      },
      effectiveSuitForFrame: playedEffective.suit,
    };
  }

  // 3. Doppelgänger played onto the table copying a Number card or other Special/Character card:
  if (isDoppel && playedEffective && doppelgangerTarget) {
    if (
      playedEffective.kind === 'number' &&
      playedEffective.suit &&
      playedEffective.value !== undefined
    ) {
      const sMeta = SUIT_META[playedEffective.suit];
      return {
        themeClass: `suit-${playedEffective.suit}`,
        cornerText: `${playedEffective.value}${sMeta.symbol}`,
        label: `=${sMeta.name} ${playedEffective.value}`,
        artworkOverride: null,
        suitCrestOverride: {
          suit: playedEffective.suit,
          rank: playedEffective.value,
        },
        originThumbUrl: '/cards/doppelganger.webp',
        effectiveSuitForFrame: playedEffective.suit,
      };
    }

    const copiedArt = getCardArtworkUrl(doppelgangerTarget.kind);
    if (copiedArt) {
      const copiedBase = getCardVisuals(doppelgangerTarget);
      return {
        ...copiedBase,
        label: `=${formatCardName(doppelgangerTarget)}`,
        artworkOverride: copiedArt,
        originThumbUrl: '/cards/doppelganger.webp',
      };
    }
  }

  if (card.kind === 'number' && card.suit && card.rank !== undefined) {
    const suitMeta = SUIT_META[card.suit];
    return {
      themeClass: `suit-${card.suit}`,
      cornerText: `${card.rank}${suitMeta.symbol}`,
      label: `${suitMeta.name} ${card.rank}`,
    };
  }

  switch (card.kind) {
    case 'necromancer':
      return {
        themeClass: 'theme-arcane',
        cornerText: 'N',
        label: 'Necromancer',
      };
    case 'lunatic':
      return {
        themeClass: 'theme-lunatic',
        cornerText: 'L',
        label: 'Lunatic',
      };
    case 'shoggoth':
      return {
        themeClass: 'theme-arcane',
        cornerText: 'N/L',
        label: 'Shoggoth',
      };
    case 'cthulhu':
      return {
        themeClass: 'theme-cthulhu',
        cornerText: 'MAX',
        label: 'Cthulhu',
      };
    case 'dreamer':
      return {
        themeClass: 'theme-lunatic',
        cornerText: 'DRM',
        label: 'Dreamer',
      };
    case 'dynamite':
      return {
        themeClass: 'theme-danger',
        cornerText: '💥',
        label: 'Dynamite',
      };
    case 'deep_one':
      return {
        themeClass: 'theme-cthulhu',
        cornerText: 'SWP',
        label: 'Deep One',
      };
    case 'puppeteer':
      return {
        themeClass: 'theme-arcane',
        cornerText: '7½',
        label: 'Puppeteer',
      };
    case 'unreliable_narrator':
      return {
        themeClass: 'theme-arcane',
        cornerText: '9¾',
        label: 'Narrator',
      };
    case 'grave_robber':
      return {
        themeClass: 'theme-lunatic',
        cornerText: 'LOW',
        label: 'Grave Robber',
      };
    case 'doppelganger': {
      const copyHint = doppelgangerTarget
        ? `=${formatCardName(doppelgangerTarget)}`
        : 'Doppelgänger';
      return {
        themeClass: 'theme-arcane',
        cornerText: 'COPY',
        label: copyHint,
      };
    }
    default:
      return {
        themeClass: 'theme-lunatic',
        cornerText: '?',
        label: SPECIAL_CARD_META[card.kind as SpecialCardId]?.name ?? card.kind,
      };
  }
}

export const CardView: React.FC<CardViewProps> = ({
  card,
  trumpSuit,
  doppelgangerTarget,
  playedEffective,
  size = 'hand',
  selected = false,
  unplayable = false,
  winner = false,
  onClick,
  onDoubleClick,
  subtitleOverride,
}) => {
  const visuals = getCardVisuals(card, doppelgangerTarget, playedEffective);
  const effectiveSuit = visuals.effectiveSuitForFrame ?? card.suit;
  const isTrump = Boolean(
    trumpSuit &&
      ((card.kind === 'number' && card.suit === trumpSuit) ||
        (playedEffective?.suit && playedEffective.suit === trumpSuit))
  );
  const fullName = formatCardName(card);
  const artworkUrl =
    visuals.artworkOverride !== undefined
      ? visuals.artworkOverride
      : getCardArtworkUrl(card.kind);
  const suitCrest =
    visuals.suitCrestOverride ??
    (!artworkUrl && card.kind === 'number' && card.suit && card.rank !== undefined
      ? { suit: card.suit, rank: card.rank }
      : null);

  const frameAccent =
    playedEffective?.shoggothMode === 'necromancer'
      ? '#f0abfc'
      : playedEffective?.shoggothMode === 'lunatic'
      ? '#93c5fd'
      : visuals.effectiveSuitForFrame
      ? getCardFrameAccent('number', visuals.effectiveSuitForFrame)
      : getCardFrameAccent(card.kind, effectiveSuit);

  const classes = [
    'game-card',
    `size-${size}`,
    visuals.themeClass,
    artworkUrl ? 'has-artwork' : 'has-svg-crest',
    selected ? 'selected' : '',
    unplayable ? 'unplayable' : '',
    winner ? 'winner-glow' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const ariaDesc = [
    fullName,
    playedEffective?.shoggothMode
      ? `(Played as ${
          playedEffective.shoggothMode === 'necromancer'
            ? 'Necromancer'
            : 'Lunatic'
        })`
      : '',
    isTrump ? '(Trump suit)' : '',
    card.kind === 'doppelganger' && doppelgangerTarget
      ? `(Copies ${formatCardName(doppelgangerTarget)})`
      : '',
    unplayable ? '(Cannot play right now)' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const innerContent = (
    <>
      {artworkUrl && (
        <>
          <img
            className="card-art-img"
            src={artworkUrl}
            alt=""
            loading="lazy"
            decoding="async"
          />
          <div className="card-art-vignette" aria-hidden="true" />
        </>
      )}

      <CardFrameSvg accentColor={frameAccent} />

      <div className="card-corner">
        <span className="card-corner-pill">{visuals.cornerText}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          {visuals.originThumbUrl && (
            <img
              src={visuals.originThumbUrl}
              alt=""
              className="card-origin-seal"
              title={`Shapeshifted from ${fullName}`}
            />
          )}
          {isTrump && (
            <span className="card-trump-star" title="Trump Suit">
              ★
            </span>
          )}
        </span>
      </div>

      {visuals.modeRibbon && (
        <div
          className={`card-mode-ribbon variant-${visuals.modeRibbon.variant}`}
          aria-hidden="true"
        >
          {visuals.modeRibbon.text}
        </div>
      )}

      {suitCrest && (
        <div className="card-center-crest" aria-hidden="true">
          <SuitCrestSvg suit={suitCrest.suit} rank={suitCrest.rank} />
        </div>
      )}

      {artworkUrl && <div className="card-art-spacer" aria-hidden="true" />}

      <div className="card-bottom-label">{subtitleOverride ?? visuals.label}</div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={classes}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        aria-label={ariaDesc}
        aria-pressed={selected}
      >
        {innerContent}
      </button>
    );
  }

  return (
    <div className={classes} role="img" aria-label={ariaDesc}>
      {innerContent}
    </div>
  );
};
