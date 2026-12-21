import {
  BotPersonalityId,
  ClientGameView,
  GameSettings,
  PlayCardChoice,
  Suit,
} from './types.js';

export type ClientMessage =
  | { type: 'create_room'; name: string; sessionToken?: string }
  | { type: 'join_room'; roomCode: string; name: string; sessionToken?: string }
  | { type: 'reconnect_room'; roomCode: string; sessionToken: string }
  | { type: 'leave_room' }
  | { type: 'add_bot' }
  | { type: 'remove_player'; playerId: string }
  | { type: 'set_bot_personality'; playerId: string; personality: BotPersonalityId }
  | { type: 'move_player'; playerId: string; direction: -1 | 1 }
  | { type: 'hand_seat_to_bot'; playerId: string }
  | { type: 'update_settings'; settings: Partial<GameSettings> }
  | { type: 'start_game' }
  | { type: 'return_to_lobby' }
  | { type: 'choose_trump'; suit: Suit }
  | { type: 'resolve_deep_one'; suit: Suit | null }
  | { type: 'submit_prediction'; prediction: number }
  | { type: 'play_card'; cardId: string; choice?: PlayCardChoice }
  | { type: 'resolve_narrator'; delta: 1 | -1 }
  | { type: 'submit_puppeteer_pass'; cardId: string }
  | { type: 'resolve_grave_robber'; handCardId: string; trickCardId: string }
  | { type: 'skip_trick_wait' }
  | { type: 'ready_next_round'; force?: boolean }
  | { type: 'send_reaction'; emoji: string };

export type ServerMessage =
  | {
      type: 'session_established';
      roomCode: string;
      playerId: string;
      sessionToken: string;
    }
  | {
      type: 'game_state';
      view: ClientGameView;
    }
  | {
      type: 'player_reaction';
      playerId: string;
      playerName: string;
      emoji: string;
    }
  | {
      type: 'left_room';
    }
  | {
      type: 'error';
      message: string;
    };
