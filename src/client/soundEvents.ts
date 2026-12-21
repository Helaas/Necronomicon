import {
  ClientGameView,
  GamePhase,
  PlayedTrickCard,
  SPECIAL_CARD_IDS,
} from '../shared/types.js';
import type { SoundName } from './sound.js';

const ACTIVE_TURN_PHASES: ReadonlySet<GamePhase> = new Set([
  'choosing_trump',
  'deep_one_trigger',
  'predicting',
  'playing',
  'resolving_narrator',
  'resolving_grave_robber',
]);

const SPECIAL_NON_DYNAMITE: ReadonlySet<string> = new Set(
  SPECIAL_CARD_IDS.filter((id) => id !== 'dynamite')
);

function mustYouAct(view: ClientGameView): boolean {
  if (!view.youId) return false;
  if (view.phase === 'resolving_puppeteer') {
    return (
      view.activePendingEffect?.type === 'puppeteer' &&
      view.activePendingEffect.waitingOnPlayerIds.includes(view.youId)
    );
  }
  return ACTIVE_TURN_PHASES.has(view.phase) && view.activePlayerId === view.youId;
}

function getAddedTrickCards(
  prev: ClientGameView,
  next: ClientGameView
): PlayedTrickCard[] {
  const nextTrick = next.currentTrick;
  if (!nextTrick || nextTrick.cards.length === 0) return [];

  const prevTrick = prev.currentTrick;
  const sameTrick =
    prevTrick !== null &&
    prev.round === next.round &&
    prevTrick.trickNumber === nextTrick.trickNumber;

  if (!sameTrick) {
    return nextTrick.cards;
  }
  if (nextTrick.cards.length > prevTrick.cards.length) {
    return nextTrick.cards.slice(prevTrick.cards.length);
  }
  return [];
}

function classifyCardSound(cards: PlayedTrickCard[]): SoundName {
  if (cards.some((entry) => entry.effective.kind === 'cthulhu')) {
    return 'cthulhu';
  }
  if (cards.some((entry) => SPECIAL_NON_DYNAMITE.has(entry.card.kind))) {
    return 'special';
  }
  return 'cardPlay';
}

export function soundsForTransition(
  prev: ClientGameView | null,
  next: ClientGameView
): SoundName[] {
  if (!prev || prev.roomCode !== next.roomCode || next.phase === 'lobby') {
    return [];
  }

  const sounds: SoundName[] = [];
  const add = (name: SoundName) => {
    if (!sounds.includes(name)) {
      sounds.push(name);
    }
  };

  const becameRoundEnd =
    prev.phase !== 'round_summary' && next.phase === 'round_summary';
  const becameGameOver =
    prev.phase !== 'game_over' && next.phase === 'game_over';

  if (
    prev.phase === 'trick_complete' &&
    next.phase !== 'trick_complete' &&
    !becameRoundEnd &&
    !becameGameOver &&
    next.round === prev.round
  ) {
    add('trickSweep');
  }

  const addedCards = getAddedTrickCards(prev, next);
  if (addedCards.length > 0) {
    add(classifyCardSound(addedCards));
  }

  if (prev.phase !== 'trick_complete' && next.phase === 'trick_complete') {
    const completedTrick = next.currentTrick ?? next.lastCompletedTrick ?? null;
    if (completedTrick?.dynamited) {
      add('dynamite');
    }
  }

  if (becameRoundEnd) {
    add('roundEnd');
  } else if (becameGameOver) {
    add('gameOver');
  }

  if (!mustYouAct(prev) && mustYouAct(next)) {
    add('yourTurn');
  }

  return sounds;
}
