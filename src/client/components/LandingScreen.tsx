import React, { useEffect, useState } from 'react';

interface LandingScreenProps {
  connected: boolean;
  initialName: string;
  initialRoomCode: string | null;
  onCreateRoom: (name: string) => void;
  onJoinRoom: (roomCode: string, name: string) => void;
  onOpenRules: () => void;
}

export const LandingScreen: React.FC<LandingScreenProps> = ({
  connected,
  initialName,
  initialRoomCode,
  onCreateRoom,
  onJoinRoom,
  onOpenRules,
}) => {
  const [name, setName] = useState(initialName);
  const [roomCode, setRoomCode] = useState(initialRoomCode ?? '');
  const [roomHint, setRoomHint] = useState<string | null>(null);

  useEffect(() => {
    if (initialRoomCode) {
      setRoomCode(initialRoomCode);
    }
  }, [initialRoomCode]);

  useEffect(() => {
    const clean = roomCode.trim().toUpperCase();
    if (clean.length < 4) {
      setRoomHint(null);
      return;
    }

    let cancelled = false;
    fetch(`/api/room/${encodeURIComponent(clean)}`)
      .then((r) => r.json())
      .then((data: { exists: boolean; playerCount?: number; phase?: string }) => {
        if (cancelled) return;
        if (data.exists) {
          setRoomHint(
            `Room ${clean} found (${data.playerCount} player${
              data.playerCount === 1 ? '' : 's'
            } • ${data.phase === 'lobby' ? 'In Lobby' : 'In Progress'})`
          );
        } else {
          setRoomHint(`No active room with code ${clean}`);
        }
      })
      .catch(() => {
        if (!cancelled) setRoomHint(null);
      });

    return () => {
      cancelled = true;
    };
  }, [roomCode]);

  const trimmedName = name.trim() || 'Cultist';

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCode.trim()) return;
    onJoinRoom(roomCode.trim().toUpperCase(), trimmedName);
  };

  return (
    <main className="page-scroll">
      <div className="landing-shell">
        <header className="brand-header">
          <div className="brand-sigil" aria-hidden="true">
            ✦ 🔮 ✦
          </div>
          <h1 className="brand-title">Necronomicon</h1>
          <p className="brand-subtitle">
            Multiplayer Trick-Prediction Card Game • 3–8 Players
          </p>
        </header>

        <section className="panel-card" aria-labelledby="enter-circle-heading">
          <h2
            id="enter-circle-heading"
            style={{ margin: '0 0 14px', fontSize: '1.1rem', color: 'var(--gold-bright)' }}
          >
            Enter the Ritual Circle
          </h2>

          <div className="field-group">
            <label className="field-label" htmlFor="player-name-input">
              Your Cultist Name
            </label>
            <input
              id="player-name-input"
              className="text-input"
              type="text"
              maxLength={22}
              placeholder="e.g. Anya, Henry, Freya..."
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="nickname"
            />
          </div>

          {initialRoomCode ? (
            <>
              <form onSubmit={handleJoinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="field-group" style={{ marginBottom: 4 }}>
                  <label className="field-label" htmlFor="room-code-input">
                    Invited Room Code
                  </label>
                  <input
                    id="room-code-input"
                    className="text-input text-input-code"
                    type="text"
                    maxLength={6}
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  />
                </div>
                {roomHint && (
                  <div style={{ fontSize: '0.83rem', color: 'var(--gold-soft)', textAlign: 'center' }}>
                    {roomHint}
                  </div>
                )}
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!connected || roomCode.trim().length < 3}
                >
                  Join Room {roomCode.trim().toUpperCase()}
                </button>
              </form>

              <div className="divider-or">or start a fresh room</div>

              <button
                type="button"
                className="btn"
                style={{ width: '100%' }}
                disabled={!connected}
                onClick={() => onCreateRoom(trimmedName)}
              >
                Create New Ritual Room
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={!connected}
                onClick={() => onCreateRoom(trimmedName)}
              >
                ✦ Create New Ritual Room
              </button>

              <div className="divider-or">or join friends</div>

              <form onSubmit={handleJoinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label" htmlFor="room-code-input">
                    Room Code
                  </label>
                  <input
                    id="room-code-input"
                    className="text-input text-input-code"
                    type="text"
                    maxLength={6}
                    placeholder="ABCD"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  />
                </div>
                {roomHint && (
                  <div style={{ fontSize: '0.83rem', color: 'var(--gold-soft)', textAlign: 'center' }}>
                    {roomHint}
                  </div>
                )}
                <button
                  type="submit"
                  className="btn btn-arcane"
                  disabled={!connected || roomCode.trim().length < 3}
                >
                  Join Existing Room
                </button>
              </form>
            </>
          )}
        </section>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: '0.83rem', color: connected ? 'var(--success)' : 'var(--warning)' }}>
            {connected ? '● Connected to server' : '◌ Connecting to server...'}
          </span>
          <button type="button" className="btn" onClick={onOpenRules}>
            📖 Rules &amp; Cards
          </button>
        </div>
      </div>
    </main>
  );
};
