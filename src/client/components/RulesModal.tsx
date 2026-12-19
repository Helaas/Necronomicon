import React, { useState } from 'react';
import { SPECIAL_CARD_META } from '../../shared/cards.js';
import { SPECIAL_CARD_IDS } from '../../shared/types.js';
import { getCardArtworkUrl } from '../cardArt.js';

interface RulesModalProps {
  onClose: () => void;
}

export const RulesModal: React.FC<RulesModalProps> = ({ onClose }) => {
  const [tab, setTab] = useState<'core' | 'specials' | 'scoring'>('core');

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <h2 id="rules-modal-title">Necronomicon — Grimoire of Rules</h2>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onClose}
            aria-label="Close rules"
          >
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div className="preset-strip" role="tablist" aria-label="Rule sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'core'}
              className={`btn preset-btn ${tab === 'core' ? 'btn-primary' : ''}`}
              onClick={() => setTab('core')}
            >
              Core Trick Rules
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'specials'}
              className={`btn preset-btn ${tab === 'specials' ? 'btn-primary' : ''}`}
              onClick={() => setTab('specials')}
            >
              9 Special Cards
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'scoring'}
              className={`btn preset-btn ${tab === 'scoring' ? 'btn-primary' : ''}`}
              onClick={() => setTab('scoring')}
            >
              Scoring &amp; 7–8 Players
            </button>
          </div>

          {tab === 'core' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, lineHeight: 1.5 }}>
              <section>
                <h3 style={{ margin: '0 0 4px', color: 'var(--gold-bright)', fontSize: '1rem' }}>
                  1. Dealing &amp; Trump Suit
                </h3>
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                  In Round 1 each player receives 1 card, in Round 2 two cards, and so on. The top
                  card of the remaining deck is revealed to determine the <strong>trump suit</strong>.
                  If a <strong>Necromancer</strong> is revealed, the player with the starting marker
                  chooses the trump suit. If a <strong>Lunatic</strong> is revealed (or no cards
                  remain in the final round), there is <strong>no trump suit</strong>.
                </p>
              </section>

              <section>
                <h3 style={{ margin: '0 0 4px', color: 'var(--gold-bright)', fontSize: '1rem' }}>
                  2. Predicting Tricks
                </h3>
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                  Starting to the left of the starting marker and proceeding clockwise, each player
                  predicts how many tricks they will win. <strong>The sum of all predictions cannot
                  equal the number of available tricks in the round</strong> (so the final predictor
                  has one forbidden number).
                </p>
              </section>

              <section>
                <h3 style={{ margin: '0 0 4px', color: 'var(--gold-bright)', fontSize: '1rem' }}>
                  3. Playing Tricks &amp; Following Suit
                </h3>
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                  The first predictor leads the first trick. Players must <strong>follow the lead
                  suit</strong> if they hold a numbered card of that color. However,{' '}
                  <strong>Necromancers, Lunatics, and Special Cards belong to no suit and can always
                  be played</strong>, even if you could follow suit!
                </p>
                <ul style={{ margin: '6px 0 0', paddingLeft: 20, color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                  <li>
                    <strong>Necromancer (or Cthulhu / Shoggoth as Necromancer):</strong> Once played
                    at any point in a trick (leading or mid-trick), all subsequent players in that
                    trick no longer have to follow suit and may play any card!
                  </li>
                  <li>
                    <strong>Lunatic lead:</strong> Everyone may play any card until someone plays a
                    Necromancer (stays free play) or a suited card (remaining players must follow
                    that suit until a Necromancer/Cthulhu is played).
                  </li>
                </ul>
              </section>

              <section>
                <h3 style={{ margin: '0 0 4px', color: 'var(--gold-bright)', fontSize: '1rem' }}>
                  4. Trick Hierarchy (Base Game)
                </h3>
                <ol style={{ margin: 0, paddingLeft: 20, color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                  <li>First <strong>Necromancer</strong> played in the trick.</li>
                  <li>Highest card of the <strong>Trump Suit</strong>.</li>
                  <li>Highest card of the <strong>Lead Suit</strong>.</li>
                  <li>First <strong>Lunatic</strong> played (only if every card is a Lunatic).</li>
                </ol>
              </section>
            </div>
          )}

          {tab === 'specials' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                Special cards are shuffled into the character deck. You can always play a special
                card, even if you could follow suit.
              </p>
              {SPECIAL_CARD_IDS.map((id) => {
                const meta = SPECIAL_CARD_META[id];
                const art = getCardArtworkUrl(id);
                return (
                  <div
                    key={id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      gap: 12,
                      alignItems: 'center',
                    }}
                  >
                    {art && (
                      <img
                        src={art}
                        alt={meta.name}
                        className="card-thumb-preview"
                        loading="lazy"
                      />
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                          marginBottom: 4,
                        }}
                      >
                        <strong style={{ color: 'var(--gold-bright)' }}>{meta.name}</strong>
                        <span className="badge-tag">{meta.trumpRevealRule}</span>
                      </div>
                      <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                        {meta.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'scoring' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, lineHeight: 1.5 }}>
              <section>
                <h3 style={{ margin: '0 0 4px', color: 'var(--gold-bright)', fontSize: '1rem' }}>
                  Experience Points (XP)
                </h3>
                <ul style={{ margin: 0, paddingLeft: 20, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                  <li>
                    <strong>Correct Prediction:</strong> <strong>+20 XP</strong> bonus plus{' '}
                    <strong>+10 XP per trick won</strong> (e.g. predicting 0 and winning 0 = +20 XP;
                    predicting 2 and winning 2 = +40 XP).
                  </li>
                  <li>
                    <strong>Incorrect Prediction:</strong> <strong>−10 XP for each trick</strong>{' '}
                    above or below your prediction.
                  </li>
                </ul>
              </section>

              <section>
                <h3 style={{ margin: '0 0 4px', color: 'var(--gold-bright)', fontSize: '1rem' }}>
                  Rounds by Player Count (3–8 Players)
                </h3>
                <p style={{ margin: '0 0 6px', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                  For 7–8 players, rank 1 of each suit is removed (56 base cards) so cards divide
                  evenly in the final round:
                </p>
                <div className="score-table-wrap">
                  <table className="score-table">
                    <thead>
                      <tr>
                        <th>Players</th>
                        <th>Official Rounds</th>
                        <th>Base Deck</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>3 Players</td>
                        <td>20 Rounds</td>
                        <td>60 Cards</td>
                      </tr>
                      <tr>
                        <td>4 Players</td>
                        <td>15 Rounds</td>
                        <td>60 Cards</td>
                      </tr>
                      <tr>
                        <td>5 Players</td>
                        <td>12 Rounds</td>
                        <td>60 Cards</td>
                      </tr>
                      <tr>
                        <td>6 Players</td>
                        <td>10 Rounds</td>
                        <td>60 Cards</td>
                      </tr>
                      <tr>
                        <td>7 Players</td>
                        <td>8 Rounds</td>
                        <td>56 Cards</td>
                      </tr>
                      <tr>
                        <td>8 Players</td>
                        <td>7 Rounds</td>
                        <td>56 Cards</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
