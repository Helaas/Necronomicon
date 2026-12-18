import { CardKind, Suit } from '../shared/types.js';

const ILLUSTRATED_KINDS = new Set<CardKind>([
  'necromancer',
  'lunatic',
  'shoggoth',
  'cthulhu',
  'dreamer',
  'dynamite',
  'deep_one',
  'puppeteer',
  'unreliable_narrator',
  'grave_robber',
  'doppelganger',
]);

export function getCardArtworkUrl(kind: CardKind): string | null {
  if (ILLUSTRATED_KINDS.has(kind)) {
    return `/cards/${kind}.webp`;
  }
  return null;
}

export function getCardFrameAccent(kind: CardKind, suit?: Suit): string {
  if (kind === 'number' && suit) {
    switch (suit) {
      case 'red':
        return '#ff94a8';
      case 'blue':
        return '#85c2ff';
      case 'green':
        return '#78f2c2';
      case 'yellow':
        return '#ffe082';
    }
  }
  switch (kind) {
    case 'cthulhu':
    case 'deep_one':
      return '#6df7ea';
    case 'dynamite':
      return '#ff9d5c';
    case 'lunatic':
    case 'dreamer':
    case 'grave_robber':
      return '#c9d2f2';
    default:
      return '#e4b8ff';
  }
}
