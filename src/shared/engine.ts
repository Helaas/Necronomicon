import { BOT_PERSONALITIES } from './botPersonalities.js';
import {
  buildDeck,
  formatCardName,
  getOfficialMaxRounds,
  normalizeSpecialCards,
  shuffleCards,
  sortHand,
  SUIT_META,
} from './cards.js';
import {
  calculateRoundScoreDelta,
  canPlayCard,
  computeEffectiveCardProps,
  determineRevealedTrumpAction,
  evaluateTrickOutcome,
  getForbiddenPrediction,
  updateTrickLeadState,
} from './rules.js';
import {
  BOT_PERSONALITY_IDS,
  BotPersonalityId,
  Card,
  ClientGameView,
  GameLogEntry,
  GameSettings,
  GameState,
  PendingEffect,
  PlayCardChoice,
  PlayerState,
  PublicPlayerView,
  SUITS,
  Suit,
} from './types.js';

let logSeq = 0;

function addLog(
  state: GameState,
  message: string,
  tone: GameLogEntry['tone'] = 'normal'
): void {
  logSeq += 1;
  state.logs.push({
    id: `log-${Date.now()}-${logSeq}`,
    timestamp: Date.now(),
    round: state.round,
    message,
    tone,
  });
  if (state.logs.length > 120) {
    state.logs = state.logs.slice(-120);
  }
}

export function createInitialGameState(
  roomCode: string,
  hostId: string,
  hostName: string
): GameState {
  const host: PlayerState = {
    id: hostId,
    name: hostName.trim() || 'Cultist 1',
    isBot: false,
    botControlled: false,
    connected: true,
    seatIndex: 0,
    score: 0,
    hand: [],
    prediction: null,
    initialPrediction: null,
    tricksWon: 0,
    dynamitedWins: 0,
    readyForNextRound: false,
    history: [],
  };

  const state: GameState = {
    roomCode,
    hostId,
    phase: 'lobby',
    settings: {
      specialCards: [],
      enforcePredictionRestriction: true,
      customMaxRounds: null,
      botDelayMs: 850,
    },
    players: [host],
    round: 0,
    maxRounds: 20,
    dealerIndex: 0,
    activePlayerId: null,
    trumpCardOnDeck: null,
    doppelgangerTarget: null,
    deepOneSwap: null,
    trumpSuit: null,
    remainingDeckCount: 0,
    currentTrick: null,
    lastCompletedTrick: null,
    roundTricks: [],
    tricksPlayedInRound: 0,
    dynamitedTricksInRound: 0,
    pendingEffects: [],
    nextTrickLeaderId: null,
    logs: [],
    winnerIds: [],
  };

  addLog(state, `${host.name} opened the ritual chamber (${roomCode}).`, 'arcane');
  return state;
}

export function addPlayerToLobby(
  state: GameState,
  playerId: string,
  name: string,
  isBot = false,
  botPersonality?: BotPersonalityId
): PlayerState {
  if (state.phase !== 'lobby') {
    throw new Error('Cannot join after the game has already started.');
  }
  if (state.players.length >= 8) {
    throw new Error('Room is full (maximum 8 players).');
  }
  const existing = state.players.find((p) => p.id === playerId);
  if (existing) {
    existing.connected = true;
    return existing;
  }

  const trimmed = name.trim() || `Cultist ${state.players.length + 1}`;
  const player: PlayerState = {
    id: playerId,
    name: trimmed,
    isBot,
    botControlled: false,
    connected: true,
    seatIndex: state.players.length,
    score: 0,
    hand: [],
    prediction: null,
    initialPrediction: null,
    tricksWon: 0,
    dynamitedWins: 0,
    readyForNextRound: isBot,
    history: [],
    ...(isBot && botPersonality ? { botPersonality } : {}),
  };

  state.players.push(player);
  if (state.players.length >= 3) {
    state.maxRounds = getEffectiveMaxRounds(state);
  }
  addLog(state, `${player.name}${isBot ? ' (Bot)' : ''} joined the circle.`);
  return player;
}

export function removePlayerFromLobby(state: GameState, targetPlayerId: string): void {
  if (state.phase !== 'lobby') {
    throw new Error('Players can only be removed while in the lobby.');
  }
  const idx = state.players.findIndex((p) => p.id === targetPlayerId);
  if (idx === -1) return;

  const [removed] = state.players.splice(idx, 1);
  state.players.forEach((p, i) => {
    p.seatIndex = i;
  });

  if (state.hostId === targetPlayerId) {
    const nextHuman = state.players.find((p) => !p.isBot) ?? state.players[0];
    if (nextHuman) {
      state.hostId = nextHuman.id;
    }
  }
  if (state.players.length >= 3) {
    state.maxRounds = getEffectiveMaxRounds(state);
  }
  addLog(state, `${removed.name} left the circle.`);
}

export function setBotPersonality(
  state: GameState,
  actorId: string,
  playerId: string,
  personality: BotPersonalityId
): void {
  if (state.phase !== 'lobby') {
    throw new Error('Bot personalities can only be changed in the lobby.');
  }
  if (actorId !== state.hostId) {
    throw new Error('Only the room host can change bot personalities.');
  }
  if (!(BOT_PERSONALITY_IDS as readonly string[]).includes(personality)) {
    throw new Error('Unknown bot personality.');
  }

  const target = state.players.find((p) => p.id === playerId);
  if (!target || !target.isBot) {
    throw new Error('Only bot seats can be assigned a personality.');
  }

  const takenByOther = state.players.some(
    (p) => p.id !== target.id && p.isBot && p.botPersonality === personality
  );
  if (takenByOther) {
    throw new Error('Another bot at the table already has that personality.');
  }

  target.botPersonality = personality;
  target.name = BOT_PERSONALITIES[personality].name;
}

export function movePlayerSeat(
  state: GameState,
  actorId: string,
  playerId: string,
  direction: -1 | 1
): void {
  if (state.phase !== 'lobby') {
    throw new Error('Seating order can only be changed in the lobby.');
  }
  if (actorId !== state.hostId) {
    throw new Error('Only the room host can reorder seating.');
  }
  if (direction !== -1 && direction !== 1) {
    throw new Error('Direction must be -1 or 1.');
  }

  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx === -1) {
    throw new Error('Unknown player.');
  }

  const nextIdx = idx + direction;
  if (nextIdx < 0 || nextIdx >= state.players.length) {
    return;
  }

  const [moved] = state.players.splice(idx, 1);
  state.players.splice(nextIdx, 0, moved);
  state.players.forEach((p, i) => {
    p.seatIndex = i;
  });
}

export function isBotDriven(player: { isBot: boolean; botControlled?: boolean }): boolean {
  return Boolean(player.isBot || player.botControlled);
}

export function handSeatToBot(
  state: GameState,
  actorId: string,
  playerId: string
): void {
  if (state.phase === 'lobby' || state.phase === 'game_over') {
    throw new Error('A bot can only take over a seat during a running game.');
  }

  const actor = state.players.find((p) => p.id === actorId);
  if (!actor || actor.isBot || !actor.connected) {
    throw new Error('Only a connected human player can hand a seat to a bot.');
  }

  const target = state.players.find((p) => p.id === playerId);
  if (!target) {
    throw new Error('Unknown player.');
  }
  if (target.isBot) {
    throw new Error('That seat is already played by a bot.');
  }
  if (target.connected) {
    throw new Error('Only an offline player can be handed over to a bot.');
  }

  if (actorId !== state.hostId && target.id !== state.hostId) {
    throw new Error('Only the room host can hand an offline seat to a bot.');
  }

  if (target.botControlled) {
    return;
  }

  target.botControlled = true;
  addLog(state, `A bot plays for ${target.name} until they return.`, 'warning');
}

export function reclaimSeat(state: GameState, playerId: string): boolean {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.botControlled) {
    return false;
  }
  player.botControlled = false;
  addLog(state, `${player.name} is back and reclaimed their seat.`, 'highlight');
  return true;
}

export function updateSettings(
  state: GameState,
  actorId: string,
  partial: Partial<GameSettings>
): void {
  if (state.phase !== 'lobby' && state.phase !== 'game_over') {
    throw new Error('Settings can only be changed in the lobby.');
  }
  if (actorId !== state.hostId) {
    throw new Error('Only the room host can change game settings.');
  }

  if (partial.specialCards !== undefined) {
    state.settings.specialCards = normalizeSpecialCards(partial.specialCards);
  }
  if (partial.enforcePredictionRestriction !== undefined) {
    state.settings.enforcePredictionRestriction = Boolean(
      partial.enforcePredictionRestriction
    );
  }
  if (partial.customMaxRounds !== undefined) {
    state.settings.customMaxRounds = partial.customMaxRounds;
  }
  if (typeof partial.botDelayMs === 'number' && Number.isFinite(partial.botDelayMs)) {
    state.settings.botDelayMs = Math.max(200, Math.min(3000, partial.botDelayMs));
  }

  if (state.players.length >= 3) {
    state.maxRounds = getEffectiveMaxRounds(state);
  }
}

export function getEffectiveMaxRounds(state: GameState): number {
  const official = getOfficialMaxRounds(state.players.length);
  if (state.settings.customMaxRounds !== null) {
    return Math.max(1, Math.min(official, Math.floor(state.settings.customMaxRounds)));
  }
  return official;
}

export function returnToLobby(state: GameState, actorId: string): void {
  if (actorId !== state.hostId) {
    throw new Error('Only the host can return the room to the lobby.');
  }
  state.phase = 'lobby';
  state.round = 0;
  state.activePlayerId = null;
  state.currentTrick = null;
  state.lastCompletedTrick = null;
  state.roundTricks = [];
  state.pendingEffects = [];
  state.trumpCardOnDeck = null;
  state.doppelgangerTarget = null;
  state.deepOneSwap = null;
  state.trumpSuit = null;
  state.winnerIds = [];
  for (const p of state.players) {
    p.botControlled = false;
    p.score = 0;
    p.hand = [];
    p.prediction = null;
    p.initialPrediction = null;
    p.tricksWon = 0;
    p.dynamitedWins = 0;
    p.readyForNextRound = p.isBot;
    p.history = [];
  }
  addLog(state, 'Returned to the ritual lobby.', 'arcane');
}

export function startGame(
  state: GameState,
  actorId: string,
  options?: { rng?: () => number; initialDealerIndex?: number; deckOverride?: Card[] }
): void {
  if (state.phase !== 'lobby' && state.phase !== 'game_over') {
    throw new Error('Game has already started.');
  }
  if (actorId !== state.hostId) {
    throw new Error('Only the host can start the game.');
  }
  if (state.players.length < 3 || state.players.length > 8) {
    throw new Error('Necronomicon requires between 3 and 8 players.');
  }

  const rng = options?.rng ?? Math.random;
  state.maxRounds = getEffectiveMaxRounds(state);
  state.winnerIds = [];

  // A seat handed to a bot stays with it in a rematch until its player returns
  for (const p of state.players) {
    p.score = 0;
    p.hand = [];
    p.prediction = null;
    p.initialPrediction = null;
    p.tricksWon = 0;
    p.dynamitedWins = 0;
    p.readyForNextRound = p.isBot;
    p.history = [];
  }

  const initialDealer =
    options?.initialDealerIndex ?? Math.floor(rng() * state.players.length);

  addLog(
    state,
    `The Necronomicon opens! ${state.players.length} players, ${state.maxRounds} rounds.`,
    'arcane'
  );

  beginRound(state, 1, initialDealer, { rng, deckOverride: options?.deckOverride });
}

export function beginRound(
  state: GameState,
  roundNumber: number,
  dealerIndex: number,
  options?: { rng?: () => number; deckOverride?: Card[] }
): void {
  const rng = options?.rng ?? Math.random;
  state.round = roundNumber;
  state.dealerIndex = dealerIndex;
  state.currentTrick = null;
  state.lastCompletedTrick = null;
  state.roundTricks = [];
  state.tricksPlayedInRound = 0;
  state.dynamitedTricksInRound = 0;
  state.pendingEffects = [];
  state.nextTrickLeaderId = null;
  state.trumpCardOnDeck = null;
  state.doppelgangerTarget = null;
  state.deepOneSwap = null;
  state.trumpSuit = null;

  for (const p of state.players) {
    p.hand = [];
    p.prediction = null;
    p.initialPrediction = null;
    p.tricksWon = 0;
    p.dynamitedWins = 0;
    p.readyForNextRound = p.isBot;
  }

  const deck = options?.deckOverride
    ? [...options.deckOverride]
    : shuffleCards(buildDeck(state.players.length, state.settings.specialCards), rng);

  const playerCount = state.players.length;
  // Deal clockwise starting to the left of the dealer
  let cursor = 0;
  for (let c = 0; c < roundNumber; c++) {
    for (let offset = 1; offset <= playerCount; offset++) {
      const seat = (dealerIndex + offset) % playerCount;
      const card = deck[cursor++];
      if (!card) {
        throw new Error('Deck ran out of cards while dealing.');
      }
      state.players[seat].hand.push(card);
    }
  }

  const stub = deck.slice(cursor);
  const dealer = state.players[dealerIndex];

  addLog(
    state,
    `— Round ${roundNumber} of ${state.maxRounds} (Starting Marker: ${dealer.name}) —`,
    'highlight'
  );

  if (stub.length === 0) {
    state.remainingDeckCount = 0;
    state.trumpSuit = null;
    addLog(state, 'All cards dealt — there is no trump suit this round.');
    finalizeTrumpOrTriggerDeepOne(state);
    return;
  }

  let revealed = stub.shift()!;
  // Rulebook (Doppelgänger): "If that card is the Deep One, immediately reveal a new card to determine the trump suit. The Doppelgänger copies this new card and all its effects."
  if (
    revealed.kind === 'deep_one' &&
    state.settings.specialCards.includes('doppelganger') &&
    stub.length > 0
  ) {
    addLog(
      state,
      'Deep One was revealed on the deck! Since Doppelgänger is in play, revealing a new card for trump...',
      'arcane'
    );
    revealed = stub.shift()!;
  }

  state.trumpCardOnDeck = revealed;
  state.doppelgangerTarget = revealed;
  state.remainingDeckCount = stub.length;

  const trumpAction = determineRevealedTrumpAction(revealed);
  if (trumpAction.outcome === 'suit') {
    state.trumpSuit = trumpAction.suit;
    addLog(
      state,
      `Revealed ${formatCardName(revealed)} — ${SUIT_META[trumpAction.suit].name} is the trump suit!`
    );
    finalizeTrumpOrTriggerDeepOne(state);
  } else if (trumpAction.outcome === 'no_trump') {
    state.trumpSuit = null;
    addLog(
      state,
      `Revealed ${formatCardName(revealed)} — No trump suit for this round!`
    );
    finalizeTrumpOrTriggerDeepOne(state);
  } else {
    state.phase = 'choosing_trump';
    state.activePlayerId = dealer.id;
    for (const p of state.players) {
      p.hand = sortHand(p.hand, null);
    }
    addLog(
      state,
      `Revealed ${formatCardName(revealed)} — ${dealer.name} must choose the trump suit.`,
      'arcane'
    );
  }
}

function finalizeTrumpOrTriggerDeepOne(state: GameState): void {
  // Check if any player holds Deep One while there is a face-up trump card on the deck
  if (state.trumpCardOnDeck !== null) {
    const holder = state.players.find((p) => p.hand.some((c) => c.kind === 'deep_one'));
    if (holder) {
      const deepOneIdx = holder.hand.findIndex((c) => c.kind === 'deep_one');
      const [deepOneCard] = holder.hand.splice(deepOneIdx, 1);
      const takenTrumpCard = state.trumpCardOnDeck;
      holder.hand.push(takenTrumpCard);
      state.trumpCardOnDeck = deepOneCard;
      state.deepOneSwap = {
        playerId: holder.id,
        takenCard: takenTrumpCard,
      };

      for (const p of state.players) {
        p.hand = sortHand(p.hand, state.trumpSuit);
      }

      state.phase = 'deep_one_trigger';
      state.activePlayerId = holder.id;
      addLog(
        state,
        `${holder.name} exchanges the Deep One for ${formatCardName(takenTrumpCard)} and will choose the trump suit (or No Trumps)!`,
        'arcane'
      );
      return;
    }
  }

  beginPredictingPhase(state);
}

function beginPredictingPhase(state: GameState): void {
  for (const p of state.players) {
    p.hand = sortHand(p.hand, state.trumpSuit);
  }
  state.phase = 'predicting';
  const firstPredictor = state.players[(state.dealerIndex + 1) % state.players.length];
  state.activePlayerId = firstPredictor.id;
}

export function chooseTrumpSuit(state: GameState, playerId: string, suit: Suit): void {
  if (state.phase !== 'choosing_trump') {
    throw new Error('Not currently choosing a trump suit.');
  }
  if (playerId !== state.activePlayerId) {
    throw new Error('Only the player with the starting marker can choose the trump suit.');
  }
  if (!SUITS.includes(suit)) {
    throw new Error('Invalid suit selection.');
  }

  const dealer = state.players.find((p) => p.id === playerId)!;
  state.trumpSuit = suit;
  addLog(state, `${dealer.name} chose ${SUIT_META[suit].name} as the trump suit!`, 'highlight');
  finalizeTrumpOrTriggerDeepOne(state);
}

export function resolveDeepOneChoice(
  state: GameState,
  playerId: string,
  suit: Suit | null
): void {
  if (state.phase !== 'deep_one_trigger') {
    throw new Error('Deep One is not currently resolving.');
  }
  if (playerId !== state.activePlayerId) {
    throw new Error('Only the holder of Deep One may choose trumps.');
  }
  if (suit !== null && !SUITS.includes(suit)) {
    throw new Error('Invalid trump choice.');
  }

  const holder = state.players.find((p) => p.id === playerId)!;
  state.trumpSuit = suit;
  if (state.deepOneSwap) {
    state.deepOneSwap.chosenSuit = suit;
  }
  if (suit) {
    addLog(
      state,
      `${holder.name} (Deep One) declared ${SUIT_META[suit].name} as the trump suit!`,
      'highlight'
    );
  } else {
    addLog(state, `${holder.name} (Deep One) declared No Trumps for this round!`, 'warning');
  }
  beginPredictingPhase(state);
}

export function submitPrediction(
  state: GameState,
  playerId: string,
  prediction: number
): void {
  if (state.phase !== 'predicting') {
    throw new Error('Not currently in the prediction phase.');
  }
  if (playerId !== state.activePlayerId) {
    throw new Error('It is not your turn to predict.');
  }
  if (!Number.isInteger(prediction) || prediction < 0 || prediction > state.round) {
    throw new Error(`Prediction must be an integer between 0 and ${state.round}.`);
  }

  const player = state.players.find((p) => p.id === playerId)!;
  const predictedSoFar = state.players.filter((p) => p.prediction !== null).length;
  const isLast = predictedSoFar === state.players.length - 1;
  const forbidden = getForbiddenPrediction(
    state.round,
    state.players.map((p) => p.prediction),
    isLast,
    state.settings.enforcePredictionRestriction
  );

  if (forbidden !== null && prediction === forbidden) {
    throw new Error(
      `Total predictions cannot equal ${state.round}. You cannot predict ${forbidden}.`
    );
  }

  player.prediction = prediction;
  player.initialPrediction = prediction;
  addLog(
    state,
    `${player.name} predicted ${prediction} ${prediction === 1 ? 'trick' : 'tricks'}.`
  );

  if (isLast) {
    const firstLeader = state.players[(state.dealerIndex + 1) % state.players.length];
    beginTrick(state, 1, firstLeader.id);
  } else {
    const nextSeat = (player.seatIndex + 1) % state.players.length;
    state.activePlayerId = state.players[nextSeat].id;
  }
}

function beginTrick(state: GameState, trickNumber: number, leaderId: string): void {
  state.phase = 'playing';
  state.activePlayerId = leaderId;
  state.currentTrick = {
    trickNumber,
    leaderId,
    leadSuit: null,
    suitLockedFree: false,
    cards: [],
    wouldBeWinnerId: null,
    winnerId: null,
    dynamited: false,
  };
}

export function playCard(
  state: GameState,
  playerId: string,
  cardId: string,
  choice?: PlayCardChoice
): void {
  if (state.phase !== 'playing' || !state.currentTrick) {
    throw new Error('Not currently playing a trick.');
  }
  if (playerId !== state.activePlayerId) {
    throw new Error('It is not your turn to play a card.');
  }

  const player = state.players.find((p) => p.id === playerId)!;
  const cardIdx = player.hand.findIndex((c) => c.id === cardId);
  if (cardIdx === -1) {
    throw new Error('That card is not in your hand.');
  }

  const card = player.hand[cardIdx];
  const legality = canPlayCard(card, player.hand, state.currentTrick);
  if (!legality.allowed) {
    throw new Error(legality.reason ?? 'Illegal card play.');
  }

  const effective = computeEffectiveCardProps(card, choice, state.doppelgangerTarget);
  player.hand.splice(cardIdx, 1);

  const trick = state.currentTrick;
  const updatedLead = updateTrickLeadState(trick, effective);
  trick.leadSuit = updatedLead.leadSuit;
  trick.suitLockedFree = updatedLead.suitLockedFree;

  trick.cards.push({
    playerId,
    card,
    choice,
    effective,
  });

  addLog(state, describeCardPlay(player.name, card, effective, state.doppelgangerTarget));

  if (trick.cards.length < state.players.length) {
    const nextSeat = (player.seatIndex + 1) % state.players.length;
    state.activePlayerId = state.players[nextSeat].id;
    return;
  }

  // Trick complete — determine winner & enqueue post-trick special effects
  const outcome = evaluateTrickOutcome(trick.cards, state.trumpSuit, trick.leadSuit);
  trick.wouldBeWinnerId = outcome.wouldBeWinnerId;
  trick.winnerId = outcome.winnerId;
  trick.dynamited = outcome.dynamited;
  state.tricksPlayedInRound += 1;
  state.nextTrickLeaderId = outcome.wouldBeWinnerId;

  const wouldBeWinner = state.players.find((p) => p.id === outcome.wouldBeWinnerId)!;
  if (outcome.dynamited) {
    state.dynamitedTricksInRound += 1;
    wouldBeWinner.dynamitedWins = (wouldBeWinner.dynamitedWins ?? 0) + 1;
    addLog(
      state,
      `Dynamite exploded! Nobody wins Trick ${trick.trickNumber} (${wouldBeWinner.name} would have won and leads next).`,
      'warning'
    );
  } else {
    wouldBeWinner.tricksWon += 1;
    addLog(
      state,
      `${wouldBeWinner.name} wins Trick ${trick.trickNumber}! (${wouldBeWinner.tricksWon}/${wouldBeWinner.prediction ?? 0})`,
      'highlight'
    );
  }

  const effects: PendingEffect[] = [];

  // 1. Unreliable Narrator: winner (or would-be winner if Dynamited) alters prediction +1 or -1
  for (const played of trick.cards) {
    if (played.effective.kind === 'unreliable_narrator') {
      effects.push({
        type: 'narrator',
        targetPlayerId: outcome.wouldBeWinnerId,
        sourceCardId: played.card.id,
      });
    }
  }

  // 2. Puppeteer & 3. Grave Robber (only if cards remain in players' hands, i.e. not last trick)
  const cardsRemainingInHand = state.players[0]?.hand.length ?? 0;
  if (cardsRemainingInHand > 0) {
    for (const played of trick.cards) {
      if (played.effective.kind === 'puppeteer') {
        effects.push({
          type: 'puppeteer',
          sourceCardId: played.card.id,
          selections: {},
        });
      }
    }

    for (const played of trick.cards) {
      if (played.effective.kind === 'grave_robber') {
        effects.push({
          type: 'grave_robber',
          playerId: played.playerId,
          sourceCardId: played.card.id,
        });
      }
    }
  }

  state.pendingEffects = effects;
  advancePendingEffectsOrCompleteTrick(state);
}

function describeCardPlay(
  playerName: string,
  card: Card,
  effective: ReturnType<typeof computeEffectiveCardProps>,
  doppelgangerTarget: Card | null
): string {
  let desc = formatCardName(card);
  if (card.kind === 'doppelganger' && doppelgangerTarget) {
    desc += ` (copying ${formatCardName(doppelgangerTarget)})`;
  }
  if (effective.shoggothMode) {
    desc += ` as ${effective.shoggothMode === 'necromancer' ? 'Necromancer' : 'Lunatic'}`;
  } else if (
    (effective.kind === 'puppeteer' || effective.kind === 'unreliable_narrator') &&
    effective.suit
  ) {
    desc += ` (${SUIT_META[effective.suit].name} ${
      effective.kind === 'puppeteer' ? '7½' : '9¾'
    })`;
  }
  return `${playerName} played ${desc}.`;
}

function advancePendingEffectsOrCompleteTrick(state: GameState): void {
  const nextEffect = state.pendingEffects[0];
  if (!nextEffect) {
    state.lastCompletedTrick = state.currentTrick;
    if (state.currentTrick) {
      state.roundTricks.push(state.currentTrick);
    }
    state.phase = 'trick_complete';
    state.activePlayerId = state.nextTrickLeaderId;
    return;
  }

  if (nextEffect.type === 'narrator') {
    state.phase = 'resolving_narrator';
    state.activePlayerId = nextEffect.targetPlayerId;
  } else if (nextEffect.type === 'puppeteer') {
    state.phase = 'resolving_puppeteer';
    state.activePlayerId = null;
  } else if (nextEffect.type === 'grave_robber') {
    state.phase = 'resolving_grave_robber';
    state.activePlayerId = nextEffect.playerId;
  }
}

export function resolveNarratorAdjustment(
  state: GameState,
  playerId: string,
  delta: 1 | -1
): void {
  const effect = state.pendingEffects[0];
  if (state.phase !== 'resolving_narrator' || !effect || effect.type !== 'narrator') {
    throw new Error('Unreliable Narrator is not currently resolving.');
  }
  if (playerId !== effect.targetPlayerId) {
    throw new Error('Only the trick winner can adjust their prediction.');
  }
  if (delta !== 1 && delta !== -1) {
    throw new Error('Adjustment must be +1 or -1.');
  }

  const player = state.players.find((p) => p.id === playerId)!;
  const current = player.prediction ?? 0;
  const updated = current + delta;
  if (updated < 0 || updated > state.round) {
    throw new Error(`Prediction must stay between 0 and ${state.round}.`);
  }

  player.prediction = updated;
  addLog(
    state,
    `${player.name} altered their prediction by ${delta > 0 ? '+1' : '−1'} (now ${updated}) from Unreliable Narrator!`,
    'arcane'
  );

  state.pendingEffects.shift();
  advancePendingEffectsOrCompleteTrick(state);
}

export function submitPuppeteerPass(
  state: GameState,
  playerId: string,
  cardId: string
): void {
  const effect = state.pendingEffects[0];
  if (state.phase !== 'resolving_puppeteer' || !effect || effect.type !== 'puppeteer') {
    throw new Error('Puppeteer card pass is not currently resolving.');
  }

  const player = state.players.find((p) => p.id === playerId);
  if (!player) {
    throw new Error('Unknown player.');
  }
  if (!player.hand.some((c) => c.id === cardId)) {
    throw new Error('Selected card is not in your hand.');
  }

  effect.selections[playerId] = cardId;

  if (Object.keys(effect.selections).length < state.players.length) {
    return;
  }

  // Everyone has chosen — pass 1 card simultaneously to the player on the left (clockwise)
  const outgoing: { toSeat: number; card: Card }[] = [];
  for (const p of state.players) {
    const chosenId = effect.selections[p.id];
    const idx = p.hand.findIndex((c) => c.id === chosenId);
    const [card] = p.hand.splice(idx, 1);
    const toSeat = (p.seatIndex + 1) % state.players.length;
    outgoing.push({ toSeat, card });
  }

  for (const item of outgoing) {
    state.players[item.toSeat].hand.push(item.card);
  }
  for (const p of state.players) {
    p.hand = sortHand(p.hand, state.trumpSuit);
  }

  addLog(
    state,
    'Puppeteer strings pulled — every player passed one card to their left!',
    'arcane'
  );

  state.pendingEffects.shift();
  advancePendingEffectsOrCompleteTrick(state);
}

export function resolveGraveRobberSwap(
  state: GameState,
  playerId: string,
  handCardId: string,
  trickCardId: string
): void {
  const effect = state.pendingEffects[0];
  if (
    state.phase !== 'resolving_grave_robber' ||
    !effect ||
    effect.type !== 'grave_robber' ||
    !state.currentTrick
  ) {
    throw new Error('Grave Robber is not currently resolving.');
  }
  if (playerId !== effect.playerId) {
    throw new Error('Only the player who played Grave Robber may exchange a card.');
  }
  if (trickCardId === effect.sourceCardId || trickCardId === 'grave_robber') {
    throw new Error('You cannot take the Grave Robber itself from the trick.');
  }

  const player = state.players.find((p) => p.id === playerId)!;
  const handIdx = player.hand.findIndex((c) => c.id === handCardId);
  if (handIdx === -1) {
    throw new Error('Selected card is not in your hand.');
  }

  const trickIdx = state.currentTrick.cards.findIndex((c) => c.card.id === trickCardId);
  if (trickIdx === -1) {
    throw new Error('Selected card is not in the current trick.');
  }

  const [givenCard] = player.hand.splice(handIdx, 1);
  const takenCard = state.currentTrick.cards[trickIdx].card;

  // Replace the slot in the trick with the card from hand (rulebook: "does not have any effect")
  state.currentTrick.cards[trickIdx] = {
    ...state.currentTrick.cards[trickIdx],
    card: givenCard,
    swappedInByGraveRobber: true,
  };

  player.hand.push(takenCard);
  player.hand = sortHand(player.hand, state.trumpSuit);

  addLog(
    state,
    `${player.name} (Grave Robber) scavenged ${formatCardName(takenCard)} from the trick!`,
    'arcane'
  );

  state.pendingEffects.shift();
  advancePendingEffectsOrCompleteTrick(state);
}

export function advanceAfterTrickComplete(state: GameState): void {
  if (state.phase !== 'trick_complete') {
    throw new Error('Trick is not awaiting completion transition.');
  }

  const roundFinished =
    state.tricksPlayedInRound >= state.round ||
    (state.players[0]?.hand.length ?? 0) === 0;

  if (!roundFinished) {
    beginTrick(state, state.tricksPlayedInRound + 1, state.nextTrickLeaderId!);
    return;
  }

  // Score the round
  state.currentTrick = null;
  for (const p of state.players) {
    const finalPred = p.prediction ?? 0;
    const initialPred = p.initialPrediction ?? finalPred;
    const delta = calculateRoundScoreDelta(finalPred, p.tricksWon);
    p.score += delta;
    p.history.push({
      round: state.round,
      initialPrediction: initialPred,
      finalPrediction: finalPred,
      tricksWon: p.tricksWon,
      dynamitedWins: p.dynamitedWins ?? 0,
      delta,
      cumulativeScore: p.score,
      hit: finalPred === p.tricksWon,
    });
    p.readyForNextRound = p.isBot;
  }

  if (state.round >= state.maxRounds) {
    const maxScore = Math.max(...state.players.map((p) => p.score));
    state.winnerIds = state.players
      .filter((p) => p.score === maxScore)
      .map((p) => p.id);
    state.phase = 'game_over';
    state.activePlayerId = null;

    const winnerNames = state.players
      .filter((p) => state.winnerIds.includes(p.id))
      .map((p) => p.name)
      .join(' & ');
    addLog(
      state,
      `Ritual complete! ${winnerNames} ${
        state.winnerIds.length > 1 ? 'share victory' : 'triumphs'
      } with ${maxScore} XP!`,
      'highlight'
    );
    return;
  }

  state.phase = 'round_summary';
  state.activePlayerId = null;
  addLog(state, `Round ${state.round} complete — experience points tallied.`, 'highlight');
}

export function markReadyForNextRound(
  state: GameState,
  playerId: string,
  options?: { forceByHost?: boolean; rng?: () => number; deckOverride?: Card[] }
): boolean {
  if (state.phase !== 'round_summary') {
    throw new Error('Not currently at the round summary screen.');
  }

  const player = state.players.find((p) => p.id === playerId);
  if (!player) {
    throw new Error('Unknown player.');
  }
  player.readyForNextRound = true;

  const force = Boolean(options?.forceByHost && playerId === state.hostId);
  const allHumansReady = state.players
    .filter((p) => !p.isBot && p.connected)
    .every((p) => p.readyForNextRound);

  if (force || allHumansReady) {
    const nextDealer = (state.dealerIndex + 1) % state.players.length;
    beginRound(state, state.round + 1, nextDealer, {
      rng: options?.rng,
      deckOverride: options?.deckOverride,
    });
    return true;
  }

  return false;
}

export function buildClientGameView(
  state: GameState,
  viewerPlayerId: string | null
): ClientGameView {
  const activeEffect = state.pendingEffects[0];
  const puppeteerSelections =
    activeEffect?.type === 'puppeteer' ? activeEffect.selections : {};

  const publicPlayers: PublicPlayerView[] = state.players.map((p) => ({
    id: p.id,
    name: p.name,
    isBot: p.isBot,
    botPersonality: p.botPersonality,
    botControlled: Boolean(p.botControlled),
    connected: p.connected,
    seatIndex: p.seatIndex,
    score: p.score,
    handCount: p.hand.length,
    prediction: p.prediction,
    initialPrediction: p.initialPrediction,
    tricksWon: p.tricksWon,
    dynamitedWins: p.dynamitedWins ?? 0,
    readyForNextRound: p.readyForNextRound,
    hasSelectedPassCard: Boolean(puppeteerSelections[p.id]),
    history: p.history,
  }));

  const you = viewerPlayerId
    ? state.players.find((p) => p.id === viewerPlayerId) ?? null
    : null;

  let activePendingView: ClientGameView['activePendingEffect'] = null;
  if (activeEffect?.type === 'narrator') {
    activePendingView = {
      type: 'narrator',
      targetPlayerId: activeEffect.targetPlayerId,
    };
  } else if (activeEffect?.type === 'puppeteer') {
    activePendingView = {
      type: 'puppeteer',
      waitingOnPlayerIds: state.players
        .filter((p) => !activeEffect.selections[p.id])
        .map((p) => p.id),
    };
  } else if (activeEffect?.type === 'grave_robber') {
    activePendingView = {
      type: 'grave_robber',
      playerId: activeEffect.playerId,
      sourceCardId: activeEffect.sourceCardId,
    };
  }

  return {
    roomCode: state.roomCode,
    hostId: state.hostId,
    youId: you?.id ?? null,
    yourHand: you ? you.hand : [],
    yourSelectedPassCardId:
      you && activeEffect?.type === 'puppeteer'
        ? activeEffect.selections[you.id] ?? null
        : null,
    phase: state.phase,
    settings: state.settings,
    players: publicPlayers,
    round: state.round,
    maxRounds: state.maxRounds,
    dealerIndex: state.dealerIndex,
    activePlayerId: state.activePlayerId,
    trumpCardOnDeck: state.trumpCardOnDeck,
    doppelgangerTarget: state.doppelgangerTarget,
    deepOneSwap: state.deepOneSwap ?? null,
    trumpSuit: state.trumpSuit,
    remainingDeckCount: state.remainingDeckCount,
    currentTrick: state.currentTrick,
    lastCompletedTrick: state.lastCompletedTrick,
    tricksPlayedInRound: state.tricksPlayedInRound,
    dynamitedTricksInRound: state.dynamitedTricksInRound,
    activePendingEffect: activePendingView,
    logs: state.logs,
    winnerIds: state.winnerIds,
  };
}
