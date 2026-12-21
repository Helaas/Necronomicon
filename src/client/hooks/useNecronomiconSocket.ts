import { useCallback, useEffect, useRef, useState } from 'react';
import { ClientMessage, ServerMessage } from '../../shared/protocol.js';
import { ClientGameView } from '../../shared/types.js';

const STORAGE_KEY = 'necronomicon_session_v1';

interface StoredSession {
  playerName: string;
  roomCode: string | null;
  sessionToken: string | null;
}

export interface PlayerReactionBubble {
  id: string;
  playerId: string;
  playerName: string;
  emoji: string;
}

function loadStoredSession(): StoredSession {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { playerName: '', roomCode: null, sessionToken: null };
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    return {
      playerName: typeof parsed.playerName === 'string' ? parsed.playerName : '',
      roomCode: typeof parsed.roomCode === 'string' ? parsed.roomCode : null,
      sessionToken:
        typeof parsed.sessionToken === 'string' ? parsed.sessionToken : null,
    };
  } catch {
    return { playerName: '', roomCode: null, sessionToken: null };
  }
}

function saveStoredSession(next: Partial<StoredSession>): StoredSession {
  const merged = { ...loadStoredSession(), ...next };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore private-browsing quota issues
  }
  return merged;
}

function getRoomCodeFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('room')?.trim().toUpperCase();
  return code || null;
}

function syncUrlRoomCode(code: string | null): void {
  const url = new URL(window.location.href);
  if (code) {
    url.searchParams.set('room', code);
  } else {
    url.searchParams.delete('room');
  }
  window.history.replaceState({}, '', url.toString());
}

export function useNecronomiconSocket() {
  const initialSession = loadStoredSession();
  const [connected, setConnected] = useState(false);
  const [gameView, setGameView] = useState<ClientGameView | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedName, setSavedName] = useState(initialSession.playerName);
  const [urlRoomCode, setUrlRoomCode] = useState<string | null>(getRoomCodeFromUrl);
  const [reactions, setReactions] = useState<Record<string, PlayerReactionBubble>>({});

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pendingOutboundRef = useRef<ClientMessage | null>(null);

  const sendMessage = useCallback((msg: ClientMessage) => {
    setErrorMessage(null);
    if (msg.type === 'create_room' || msg.type === 'join_room') {
      saveStoredSession({ playerName: msg.name });
      setSavedName(msg.name);
    }

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    } else {
      pendingOutboundRef.current = msg;
    }
  }, []);

  const connect = useCallback(() => {
    if (
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      const pending = pendingOutboundRef.current;
      pendingOutboundRef.current = null;

      // A queued create/join takes its own seat. Anything else (a card play, a bid) was tapped
      // while the socket was down and only works once this new socket has its seat back, so the
      // reconnect has to go out first.
      const pendingTakesSeat =
        pending?.type === 'create_room' || pending?.type === 'join_room';

      if (!pendingTakesSeat) {
        const stored = loadStoredSession();
        const targetUrlRoom = getRoomCodeFromUrl();
        const reconnectCode = targetUrlRoom ?? stored.roomCode;

        if (
          reconnectCode &&
          stored.sessionToken &&
          stored.roomCode === reconnectCode
        ) {
          ws.send(
            JSON.stringify({
              type: 'reconnect_room',
              roomCode: reconnectCode,
              sessionToken: stored.sessionToken,
            } satisfies ClientMessage)
          );
        }
      }

      if (pending) {
        ws.send(JSON.stringify(pending));
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        if (msg.type === 'session_established') {
          saveStoredSession({
            roomCode: msg.roomCode,
            sessionToken: msg.sessionToken,
          });
          syncUrlRoomCode(msg.roomCode);
          setUrlRoomCode(msg.roomCode);
        } else if (msg.type === 'game_state') {
          setGameView(msg.view);
          setErrorMessage(null);
        } else if (msg.type === 'left_room') {
          saveStoredSession({ roomCode: null });
          syncUrlRoomCode(null);
          setUrlRoomCode(null);
          setGameView(null);
        } else if (msg.type === 'player_reaction') {
          const id = `${msg.playerId}-${Date.now()}`;
          setReactions((prev) => ({
            ...prev,
            [msg.playerId]: {
              id,
              playerId: msg.playerId,
              playerName: msg.playerName,
              emoji: msg.emoji,
            },
          }));
          window.setTimeout(() => {
            setReactions((prev) => {
              if (prev[msg.playerId]?.id !== id) return prev;
              const copy = { ...prev };
              delete copy[msg.playerId];
              return copy;
            });
          }, 3200);
        } else if (msg.type === 'error') {
          setErrorMessage(msg.message);
          // Clear stale auto-reconnect room if room is gone
          if (
            msg.message.includes('no longer active') ||
            msg.message.includes('restore your seat')
          ) {
            saveStoredSession({ roomCode: null });
          }
        }
      } catch {
        // Ignore malformed payloads
      }
    };

    ws.onclose = () => {
      setConnected(false);
      wsRef.current = null;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        connect();
      }, 1200);
    };
  }, []);

  useEffect(() => {
    connect();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [connect]);

  const createRoom = useCallback(
    (name: string) => {
      const stored = loadStoredSession();
      sendMessage({
        type: 'create_room',
        name,
        sessionToken: stored.sessionToken ?? undefined,
      });
    },
    [sendMessage]
  );

  const joinRoom = useCallback(
    (roomCode: string, name: string) => {
      const stored = loadStoredSession();
      sendMessage({
        type: 'join_room',
        roomCode: roomCode.trim().toUpperCase(),
        name,
        sessionToken: stored.sessionToken ?? undefined,
      });
    },
    [sendMessage]
  );

  const clearError = useCallback(() => setErrorMessage(null), []);

  return {
    connected,
    gameView,
    errorMessage,
    clearError,
    savedName,
    urlRoomCode,
    reactions,
    createRoom,
    joinRoom,
    sendMessage,
  };
}
