import React, { useState } from 'react';
import { describeBot } from '../../shared/botPersonalities.js';
import { getOfficialMaxRounds, SPECIAL_CARD_META } from '../../shared/cards.js';
import { ClientMessage } from '../../shared/protocol.js';
import {
  ClientGameView,
  SPECIAL_CARD_IDS,
  SpecialCardId,
} from '../../shared/types.js';
import { getCardArtworkUrl } from '../cardArt.js';

interface LobbyScreenProps {
  view: ClientGameView;
  sendMessage: (msg: ClientMessage) => void;
  onOpenRules: () => void;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  view,
  sendMessage,
  onOpenRules,
}) => {
  const [copied, setCopied] = useState(false);
  const isHost = view.youId === view.hostId;
  const playerCount = view.players.length;
  const canStart = playerCount >= 3 && playerCount <= 8;
  const officialRounds = playerCount >= 3 ? getOfficialMaxRounds(playerCount) : 20;

  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${view.roomCode}`;

  const handleShareInvite = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Join my Necronomicon room (${view.roomCode})`,
          text: `Join our Necronomicon card game! Room code: ${view.roomCode}`,
          url: inviteUrl,
        });
        return;
      } catch {
        // Fallback to clipboard copy if user dismissed native share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Ignore
    }
  };

  const toggleSpecialCard = (id: SpecialCardId) => {
    if (!isHost) return;
    const current = new Set<SpecialCardId>(view.settings.specialCards);
    const has = current.has(id);
    if (has) {
      current.delete(id);
      if (id === 'cthulhu' || id === 'dreamer') {
        current.delete('cthulhu');
        current.delete('dreamer');
      }
    } else {
      current.add(id);
      if (id === 'cthulhu' || id === 'dreamer') {
        current.add('cthulhu');
        current.add('dreamer');
      }
    }
    sendMessage({
      type: 'update_settings',
      settings: { specialCards: Array.from(current) },
    });
  };

  const applyPreset = (specials: SpecialCardId[]) => {
    if (!isHost) return;
    sendMessage({
      type: 'update_settings',
      settings: { specialCards: specials },
    });
  };

  return (
    <main className="page-scroll">
      <div className="lobby-shell">
        <header className="lobby-topbar">
          <div>
            <h1 style={{ margin: 0, fontSize: '1.5rem', color: 'var(--gold-bright)', fontFamily: 'Georgia, serif' }}>
              Necronomicon Lobby
            </h1>
            <p style={{ margin: '2px 0 0', fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
              Share the room link or code with 3–8 friends
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div className="room-code-box" aria-label={`Room code ${view.roomCode}`}>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>CODE</span>
              <span className="room-code-value">{view.roomCode}</span>
            </div>
            <button type="button" className="btn btn-primary" onClick={handleShareInvite}>
              {copied ? '✓ Link Copied!' : '🔗 Invite Friends'}
            </button>
            <button type="button" className="btn" onClick={onOpenRules}>
              📖 Rules
            </button>
          </div>
        </header>

        <div className="lobby-grid">
          {/* Players Circle */}
          <section className="panel-card" aria-labelledby="players-heading">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <h2 id="players-heading" style={{ margin: 0, fontSize: '1.08rem', color: 'var(--gold-bright)' }}>
                Cultists Seated ({playerCount} / 8)
              </h2>
              {playerCount >= 7 && (
                <span className="badge-tag">7–8p Extended Variant</span>
              )}
            </div>

            <ul className="seat-list">
              {view.players.map((p) => (
                <li key={p.id} className="seat-row">
                  <div className="seat-meta">
                    <span
                      className={`status-dot ${p.connected ? 'online' : 'offline'}`}
                      title={p.connected ? 'Online' : 'Offline'}
                    />
                    <div className="seat-identity">
                      <div className="seat-identity-line">
                        <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {p.name}
                        </strong>
                        {p.id === view.youId && <span className="badge-tag">You</span>}
                        {p.id === view.hostId && <span className="badge-tag">Host</span>}
                        {p.isBot && <span className="badge-tag">AI Bot</span>}
                      </div>
                      {p.isBot && <p className="seat-tagline">{describeBot(p)}</p>}
                    </div>
                  </div>
                  {isHost && p.id !== view.youId && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: '4px 12px', fontSize: '0.8rem' }}
                      onClick={() => sendMessage({ type: 'remove_player', playerId: p.id })}
                      aria-label={`Remove ${p.name}`}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>

            {isHost && playerCount < 8 && (
              <button
                type="button"
                className="btn"
                style={{ width: '100%' }}
                onClick={() => sendMessage({ type: 'add_bot' })}
              >
                + Add AI Cultist Bot
              </button>
            )}

            {!canStart && (
              <p style={{ margin: '12px 0 0', fontSize: '0.85rem', color: 'var(--warning)' }}>
                Seat at least {3 - playerCount} more player{3 - playerCount === 1 ? '' : 's'} (or AI
                bots) to begin.
              </p>
            )}
          </section>

          {/* Game Settings */}
          <section className="panel-card" aria-labelledby="settings-heading">
            <h2 id="settings-heading" style={{ margin: '0 0 12px', fontSize: '1.08rem', color: 'var(--gold-bright)' }}>
              Ritual Rules &amp; Special Cards
            </h2>

            <div className="field-group">
              <label className="field-label" htmlFor="round-count-select">
                Game Length
              </label>
              <select
                id="round-count-select"
                className="text-input"
                disabled={!isHost}
                value={view.settings.customMaxRounds === null ? 'official' : String(view.settings.customMaxRounds)}
                onChange={(e) => {
                  const val = e.target.value;
                  sendMessage({
                    type: 'update_settings',
                    settings: {
                      customMaxRounds: val === 'official' ? null : Number(val),
                    },
                  });
                }}
              >
                <option value="official">
                  Official Full Game ({officialRounds} Rounds)
                </option>
                <option value="5">Quick Ritual (5 Rounds)</option>
                <option value="8">Short Ritual (8 Rounds)</option>
                <option value="10">Medium Ritual (10 Rounds)</option>
              </select>
            </div>

            <div className="field-group">
              <button
                type="button"
                role="switch"
                aria-checked={view.settings.enforcePredictionRestriction}
                disabled={!isHost}
                className={`special-toggle ${
                  view.settings.enforcePredictionRestriction ? 'active' : ''
                }`}
                style={{ width: '100%', minHeight: 52, justifyContent: 'center' }}
                onClick={() =>
                  sendMessage({
                    type: 'update_settings',
                    settings: {
                      enforcePredictionRestriction:
                        !view.settings.enforcePredictionRestriction,
                    },
                  })
                }
              >
                <span style={{ fontSize: '0.9rem' }}>
                  <strong>
                    {view.settings.enforcePredictionRestriction ? '✓ ' : '✕ '}
                    Prediction Hook Rule:
                  </strong>{' '}
                  Total predictions cannot equal available tricks
                </span>
              </button>
            </div>

            <div style={{ marginBottom: 8, fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Special Cards ({view.settings.specialCards.length} / 9 active)
            </div>

            {isHost && (
              <div className="preset-strip">
                <button
                  type="button"
                  className={`btn preset-btn ${view.settings.specialCards.length === 0 ? 'btn-arcane' : ''}`}
                  onClick={() => applyPreset([])}
                >
                  Base Game (0)
                </button>
                <button
                  type="button"
                  className={`btn preset-btn ${
                    view.settings.specialCards.length === 1 &&
                    view.settings.specialCards[0] === 'shoggoth'
                      ? 'btn-arcane'
                      : ''
                  }`}
                  onClick={() => applyPreset(['shoggoth'])}
                >
                  Starter (+Shoggoth)
                </button>
                <button
                  type="button"
                  className="btn preset-btn"
                  onClick={() => applyPreset(['shoggoth', 'cthulhu', 'dreamer', 'dynamite'])}
                >
                  Old Ones (4)
                </button>
                <button
                  type="button"
                  className={`btn preset-btn ${view.settings.specialCards.length === 9 ? 'btn-arcane' : ''}`}
                  onClick={() => applyPreset([...SPECIAL_CARD_IDS])}
                >
                  All 9 Specials
                </button>
              </div>
            )}

            <div className="specials-grid">
              {SPECIAL_CARD_IDS.map((id) => {
                const meta = SPECIAL_CARD_META[id];
                const active = view.settings.specialCards.includes(id);
                const art = getCardArtworkUrl(id);
                return (
                  <button
                    key={id}
                    type="button"
                    disabled={!isHost}
                    onClick={() => toggleSpecialCard(id)}
                    aria-pressed={active}
                    className={`special-toggle ${active ? 'active' : ''}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
                  >
                    {art && (
                      <img
                        src={art}
                        alt=""
                        className="card-thumb-preview"
                        style={{ width: 40, height: 54 }}
                        loading="lazy"
                      />
                    )}
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center', gap: 6 }}>
                        <strong style={{ fontSize: '0.9rem', color: active ? '#fff' : 'var(--text-primary)' }}>
                          {active ? '✓ ' : ''}
                          {meta.name}
                        </strong>
                        <span style={{ fontSize: '0.75rem', color: 'var(--gold-soft)' }}>
                          {meta.valueLabel}
                        </span>
                      </div>
                      <span style={{ fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
                        {meta.tagline}
                        {meta.pairedWith ? ' (paired)' : ''}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      <footer className="lobby-footer-bar">
        <div className="lobby-footer-inner">
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => sendMessage({ type: 'leave_room' })}
          >
            Leave Room
          </button>

          {isHost ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canStart}
              onClick={() => sendMessage({ type: 'start_game' })}
            >
              ✦ Start Necronomicon ({playerCount} Players)
            </button>
          ) : (
            <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              Waiting for host to begin the ritual...
            </span>
          )}
        </div>
      </footer>
    </main>
  );
};
