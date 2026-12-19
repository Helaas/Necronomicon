import { Card, SpecialCardId, SUITS, Suit } from './types.js';

export interface SpecialCardMeta {
  id: SpecialCardId;
  name: string;
  tagline: string;
  valueLabel: string;
  trumpRevealRule: string;
  description: string;
  pairedWith?: SpecialCardId;
}

export const SUIT_META: Record<
  Suit,
  { name: string; title: string; symbol: string; shortLabel: string }
> = {
  red: {
    name: 'Red',
    title: 'Crimson Tome',
    symbol: '❖',
    shortLabel: 'RED',
  },
  blue: {
    name: 'Blue',
    title: 'Abyssal Tide',
    symbol: '◈',
    shortLabel: 'BLU',
  },
  green: {
    name: 'Green',
    title: 'Eldritch Sign',
    symbol: '✦',
    shortLabel: 'GRN',
  },
  yellow: {
    name: 'Yellow',
    title: 'Yellow King',
    symbol: '❂',
    shortLabel: 'YEL',
  },
};

export const SPECIAL_CARD_META: Record<SpecialCardId, SpecialCardMeta> = {
  shoggoth: {
    id: 'shoggoth',
    name: 'Shoggoth',
    tagline: 'Shapeshifting horror',
    valueLabel: 'Necro / Lunatic',
    trumpRevealRule: 'Dealer chooses trump suit',
    description:
      'When played, choose whether it acts as a Necromancer or a Lunatic for the rest of the trick (if Necromancer, players after it no longer have to follow suit).',
  },
  cthulhu: {
    id: 'cthulhu',
    name: 'Cthulhu',
    tagline: 'Supreme Great Old One',
    valueLabel: 'MAX',
    trumpRevealRule: 'Dealer chooses trump suit',
    description:
      'Highest value in the game — beats every Necromancer and wins every trick (unless Dreamer is in the same trick), and players after it no longer have to follow suit! Always paired with Dreamer.',
    pairedWith: 'dreamer',
  },
  dreamer: {
    id: 'dreamer',
    name: 'Dreamer',
    tagline: 'Slumbering nemesis of Cthulhu',
    valueLabel: '< Lunatic',
    trumpRevealRule: 'No trumps this round',
    description:
      'Lower than any Lunatic, EXCEPT when Cthulhu is in the same trick — then the Dreamer wins the trick! Always played together with Cthulhu.',
    pairedWith: 'cthulhu',
  },
  dynamite: {
    id: 'dynamite',
    name: 'Dynamite',
    tagline: 'Explosive cancellation',
    valueLabel: 'BOOM',
    trumpRevealRule: 'No trumps this round',
    description:
      'Nobody wins the trick! Set the trick aside. Whoever would have won without Dynamite leads the next trick. Puppeteer and Unreliable Narrator effects still trigger.',
  },
  deep_one: {
    id: 'deep_one',
    name: 'Deep One',
    tagline: 'Pre-prediction trump swapper',
    valueLabel: 'SWAP',
    trumpRevealRule: 'Dealer chooses trump suit',
    description:
      'If dealt to you, before predictions begin you exchange Deep One for the face-up trump card and choose any trump suit or "No trumps".',
  },
  puppeteer: {
    id: 'puppeteer',
    name: 'Puppeteer',
    tagline: 'Master of shifting hands',
    valueLabel: '7½',
    trumpRevealRule: 'Dealer chooses trump suit',
    description:
      'Value 7½ (between 7 and 8). May always be played; choose its suit on play. After the trick (unless it is the last trick), everyone simultaneously passes 1 card to their left.',
  },
  unreliable_narrator: {
    id: 'unreliable_narrator',
    name: 'Unreliable Narrator',
    tagline: 'Twister of fate and prophecy',
    valueLabel: '9¾',
    trumpRevealRule: 'Dealer chooses trump suit',
    description:
      'Value 9¾ (between 9 and 10). May always be played; choose its suit on play. Whoever wins (or would have won before Dynamite) alters their prediction by +1 or −1.',
  },
  grave_robber: {
    id: 'grave_robber',
    name: 'Grave Robber',
    tagline: 'Scavenger of fallen tricks',
    valueLabel: 'LOWEST',
    trumpRevealRule: 'No trumps this round',
    description:
      'Lower than both Lunatic and Dreamer. After the trick resolves, swap 1 card from your hand with any card from the trick (except Grave Robber itself).',
  },
  doppelganger: {
    id: 'doppelganger',
    name: 'Doppelgänger',
    tagline: 'Mirror of the revealed sign',
    valueLabel: 'COPY',
    trumpRevealRule: 'Dealer chooses trump suit',
    description:
      'Copies the card revealed when determining the trump suit, including all special effects. If Deep One was revealed, a new trump card is immediately revealed and copied.',
  },
};

export function getOfficialMaxRounds(playerCount: number): number {
  switch (playerCount) {
    case 3:
      return 20;
    case 4:
      return 15;
    case 5:
      return 12;
    case 6:
      return 10;
    case 7:
      return 8;
    case 8:
      return 7;
    default:
      throw new Error(`Invalid player count: ${playerCount}. Necronomicon requires 3–8 players.`);
  }
}

export function normalizeSpecialCards(specials: SpecialCardId[]): SpecialCardId[] {
  const set = new Set<SpecialCardId>(specials);
  // Rulebook: "Cthulhu and the Dreamer should always come into play together."
  if (set.has('cthulhu') || set.has('dreamer')) {
    set.add('cthulhu');
    set.add('dreamer');
  }
  return Array.from(set);
}

/**
 * Builds the deck according to player count and active special cards:
 * - 3–6 players: 60 character cards (4 suits × ranks 1–13 = 52 + 4 Necromancers + 4 Lunatics)
 * - 7–8 players: remove 4 numbered cards (rank 1 of each suit) -> 56 character cards
 * - Plus enabled special cards.
 */
export function buildDeck(playerCount: number, specialCards: SpecialCardId[]): Card[] {
  const extended7or8 = playerCount >= 7;
  const minRank = extended7or8 ? 2 : 1; // Remove rank 1 of each suit for 7-8 players (56 base cards)
  const deck: Card[] = [];

  for (const suit of SUITS) {
    for (let rank = minRank; rank <= 13; rank++) {
      deck.push({
        id: `${suit}-${rank}`,
        kind: 'number',
        suit,
        rank,
      });
    }
  }

  for (let i = 1; i <= 4; i++) {
    deck.push({ id: `necromancer-${i}`, kind: 'necromancer' });
  }

  for (let i = 1; i <= 4; i++) {
    deck.push({ id: `lunatic-${i}`, kind: 'lunatic' });
  }

  const normalized = normalizeSpecialCards(specialCards);
  for (const specialId of normalized) {
    deck.push({ id: specialId, kind: specialId });
  }

  return deck;
}

export function shuffleCards(cards: Card[], rng: () => number = Math.random): Card[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function formatCardName(card: Card): string {
  if (card.kind === 'number' && card.suit && card.rank !== undefined) {
    return `${SUIT_META[card.suit].name} ${card.rank}`;
  }
  if (card.kind === 'necromancer') return 'Necromancer';
  if (card.kind === 'lunatic') return 'Lunatic';
  return SPECIAL_CARD_META[card.kind as SpecialCardId]?.name ?? card.kind;
}

export function sortHand(cards: Card[], trumpSuit: Suit | null): Card[] {
  const suitOrder: Record<Suit, number> = {
    red: trumpSuit === 'red' ? 0 : 1,
    blue: trumpSuit === 'blue' ? 0 : 2,
    green: trumpSuit === 'green' ? 0 : 3,
    yellow: trumpSuit === 'yellow' ? 0 : 4,
  };

  const kindPriority = (c: Card): number => {
    if (c.kind === 'cthulhu') return -10;
    if (c.kind === 'necromancer') return -9;
    if (c.kind === 'shoggoth') return -8;
    if (c.kind === 'doppelganger') return -7;
    if (c.kind === 'deep_one') return -6;
    if (c.kind === 'unreliable_narrator') return -5;
    if (c.kind === 'puppeteer') return -4;
    if (c.kind === 'number') return suitOrder[c.suit!];
    if (c.kind === 'dynamite') return 10;
    if (c.kind === 'lunatic') return 11;
    if (c.kind === 'dreamer') return 12;
    if (c.kind === 'grave_robber') return 13;
    return 20;
  };

  return [...cards].sort((a, b) => {
    const pa = kindPriority(a);
    const pb = kindPriority(b);
    if (pa !== pb) return pa - pb;
    if (a.kind === 'number' && b.kind === 'number') {
      return (a.rank ?? 0) - (b.rank ?? 0);
    }
    return a.id.localeCompare(b.id);
  });
}
