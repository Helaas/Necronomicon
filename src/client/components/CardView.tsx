import React from 'react';
import { formatCardName, SPECIAL_CARD_META, SUIT_META } from '../../shared/cards.js';
import { Card, SpecialCardId, Suit } from '../../shared/types.js';
import { getCardArtworkUrl, getCardFrameAccent } from '../cardArt.js';
import { CardFrameSvg, SuitCrestSvg } from './CardArtSvg.js';

interface CardViewProps {
  card: Card;
  trumpSuit?: Suit | null;
  doppelgangerTarget?: Card | null;
  size?: 'hand' | 'table' | 'small';
  selected?: boolean;
  unplayable?: boolean;
  winner?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  subtitleOverride?: string;
}

function getCardVisuals(
  card: Card,
  doppelgangerTarget?: Card | null
): {
  themeClass: string;
  cornerText: string;
  label: string;
} {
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
  size = 'hand',
  selected = false,
  unplayable = false,
  winner = false,
  onClick,
  onDoubleClick,
  subtitleOverride,
}) => {
  const visuals = getCardVisuals(card, doppelgangerTarget);
  const isTrump = Boolean(trumpSuit && card.kind === 'number' && card.suit === trumpSuit);
  const fullName = formatCardName(card);
  const artworkUrl = getCardArtworkUrl(card.kind);
  const frameAccent = getCardFrameAccent(card.kind, card.suit);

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
        {isTrump && (
          <span className="card-trump-star" title="Trump Suit">
            ★
          </span>
        )}
      </div>

      {!artworkUrl && card.kind === 'number' && card.suit && card.rank !== undefined && (
        <div className="card-center-crest" aria-hidden="true">
          <SuitCrestSvg suit={card.suit} rank={card.rank} />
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
