import React, { useEffect, useRef, useState } from 'react';
import { ClientGameView } from '../shared/types.js';
import { GameTable } from './components/GameTable.js';
import { LandingScreen } from './components/LandingScreen.js';
import { LobbyScreen } from './components/LobbyScreen.js';
import { RulesModal } from './components/RulesModal.js';
import { ScorepadModal } from './components/ScorepadModal.js';
import { useNecronomiconSocket } from './hooks/useNecronomiconSocket.js';
import { playSound, useSoundEnabled } from './sound.js';
import { soundsForTransition } from './soundEvents.js';

export const App: React.FC = () => {
  const {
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
  } = useNecronomiconSocket();

  const [showRules, setShowRules] = useState(false);
  const [showScorepad, setShowScorepad] = useState(false);

  // Arms first-gesture audio resume on page reload when sound is already enabled
  useSoundEnabled();

  const prevViewRef = useRef<ClientGameView | null>(null);
  useEffect(() => {
    const prev = prevViewRef.current;
    prevViewRef.current = gameView;
    if (!gameView) return;
    const sounds = soundsForTransition(prev, gameView);
    for (const name of sounds) {
      playSound(name);
    }
  }, [gameView]);

  return (
    <>
      {errorMessage && (
        <div className="toast-banner" role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="btn"
            style={{ minHeight: 36, minWidth: 36, padding: '2px 10px' }}
            onClick={clearError}
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}

      {!gameView ? (
        <LandingScreen
          connected={connected}
          initialName={savedName}
          initialRoomCode={urlRoomCode}
          onCreateRoom={createRoom}
          onJoinRoom={joinRoom}
          onOpenRules={() => setShowRules(true)}
        />
      ) : gameView.phase === 'lobby' ? (
        <LobbyScreen
          view={gameView}
          sendMessage={sendMessage}
          onOpenRules={() => setShowRules(true)}
        />
      ) : (
        <GameTable
          view={gameView}
          reactions={reactions}
          sendMessage={sendMessage}
          onOpenRules={() => setShowRules(true)}
          onOpenScorepad={() => setShowScorepad(true)}
        />
      )}

      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      {showScorepad && gameView && (
        <ScorepadModal view={gameView} onClose={() => setShowScorepad(false)} />
      )}
    </>
  );
};
