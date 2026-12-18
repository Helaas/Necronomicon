import React from 'react';
import { Suit } from '../../shared/types.js';

interface CardFrameSvgProps {
  accentColor: string;
  secondaryColor?: string;
}

/**
 * Ornate Art-Nouveau / Eldritch filigree border overlaid on every card.
 * Scales crisply at any card size via preserveAspectRatio="none" / vector coordinates.
 */
export const CardFrameSvg: React.FC<CardFrameSvgProps> = ({
  accentColor,
  secondaryColor = 'rgba(242, 207, 126, 0.42)',
}) => (
  <svg
    className="card-frame-svg"
    viewBox="0 0 120 170"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    {/* Outer hairline */}
    <rect
      x="3.5"
      y="3.5"
      width="113"
      height="163"
      rx="9"
      stroke={accentColor}
      strokeOpacity="0.6"
      strokeWidth="1"
    />
    {/* Inner arcane bevel frame */}
    <path
      d="M12 7.5 H108 L112.5 12 V158 L108 162.5 H12 L7.5 158 V12 Z"
      stroke={secondaryColor}
      strokeWidth="0.9"
    />
    {/* Corner occult flourishes */}
    <path
      d="M7.5 22 C11 16, 16 11, 22 7.5 M7.5 15 L15 7.5"
      stroke={accentColor}
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <path
      d="M112.5 22 C109 16, 104 11, 98 7.5 M112.5 15 L105 7.5"
      stroke={accentColor}
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <path
      d="M7.5 148 C11 154, 16 159, 22 162.5 M7.5 155 L15 162.5"
      stroke={accentColor}
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <path
      d="M112.5 148 C109 154, 104 159, 98 162.5 M112.5 155 L105 162.5"
      stroke={accentColor}
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    {/* Corner diamond pips */}
    <polygon points="11,11 13.5,8.5 16,11 13.5,13.5" fill={accentColor} fillOpacity="0.85" />
    <polygon points="104,11 106.5,8.5 109,11 106.5,13.5" fill={accentColor} fillOpacity="0.85" />
    <polygon points="11,159 13.5,156.5 16,159 13.5,161.5" fill={accentColor} fillOpacity="0.85" />
    <polygon points="104,159 106.5,156.5 109,159 106.5,161.5" fill={accentColor} fillOpacity="0.85" />
  </svg>
);

interface SuitCrestSvgProps {
  suit: Suit;
  rank: number;
}

/**
 * Custom engraved Lovecraftian crests for the 4 numbered suits (ranks 1–13).
 * High ranks (10–13) gain an ornate outer halo ring so strong cards stand out in a fan.
 */
export const SuitCrestSvg: React.FC<SuitCrestSvgProps> = ({ suit, rank }) => {
  const isHighRank = rank >= 10;
  const isMidRank = rank >= 6;

  switch (suit) {
    case 'red':
      // Crimson Tome — Arcane Grimoire & All-Seeing Ruby Eye
      return (
        <svg
          className="suit-crest-svg"
          viewBox="0 0 100 100"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {isHighRank && (
            <circle
              cx="50"
              cy="50"
              r="43"
              stroke="#ff9eb0"
              strokeOpacity="0.42"
              strokeWidth="1.3"
              strokeDasharray="3 3"
            />
          )}
          {isMidRank && (
            <polygon
              points="50,10 86,50 50,90 14,50"
              stroke="#f25c78"
              strokeOpacity="0.38"
              strokeWidth="1.2"
            />
          )}
          {/* Radiating rays */}
          <path
            d="M50 15 V25 M50 75 V85 M17 50 H27 M73 50 H83 M27 27 L34 34 M66 66 L73 73 M73 27 L66 34 M34 66 L27 73"
            stroke="#ffb3c1"
            strokeOpacity="0.65"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          {/* Open Tome Pages */}
          <path
            d="M22 36 C32 32, 43 34, 50 40 C57 34, 68 32, 78 36 V68 C68 64, 57 66, 50 72 C43 66, 32 64, 22 68 Z"
            fill="rgba(130, 22, 46, 0.72)"
            stroke="#ff9eb0"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M50 40 V72" stroke="#ffd1da" strokeWidth="1.6" />
          {/* Ruby Diamond Eye Crest */}
          <polygon
            points="50,24 62,38 50,52 38,38"
            fill="#ff4d6d"
            stroke="#ffe3e8"
            strokeWidth="1.8"
          />
          <ellipse cx="50" cy="38" rx="3.2" ry="5.5" fill="#29060e" />
        </svg>
      );

    case 'blue':
      // Abyssal Tide — Kraken Tentacles & Sunken Sapphire Compass
      return (
        <svg
          className="suit-crest-svg"
          viewBox="0 0 100 100"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {isHighRank && (
            <circle
              cx="50"
              cy="50"
              r="43"
              stroke="#99ccff"
              strokeOpacity="0.45"
              strokeWidth="1.3"
              strokeDasharray="4 2.5"
            />
          )}
          {isMidRank && (
            <circle
              cx="50"
              cy="50"
              r="34"
              stroke="#55a6ff"
              strokeOpacity="0.35"
              strokeWidth="1.2"
            />
          )}
          {/* Twin curling tentacles */}
          <path
            d="M26 76 C16 62, 20 40, 35 32 C27 44, 28 58, 38 66"
            stroke="#7abaff"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M74 76 C84 62, 80 40, 65 32 C73 44, 72 58, 62 66"
            stroke="#7abaff"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          {/* Abyssal waves */}
          <path
            d="M24 78 Q37 71, 50 78 T76 78"
            stroke="#b5d8ff"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {/* Central Sapphire Gem */}
          <polygon
            points="50,18 68,48 50,72 32,48"
            fill="rgba(26, 98, 186, 0.78)"
            stroke="#cce6ff"
            strokeWidth="2"
          />
          <polygon
            points="50,28 59,48 50,62 41,48"
            fill="#55a6ff"
            fillOpacity="0.65"
          />
          <circle cx="50" cy="48" r="3.5" fill="#e8f4ff" />
        </svg>
      );

    case 'green':
      // Eldritch Sign — Runic Alchemical Ward & Five-Pointed Elder Star
      return (
        <svg
          className="suit-crest-svg"
          viewBox="0 0 100 100"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {isHighRank && (
            <circle
              cx="50"
              cy="50"
              r="43"
              stroke="#9ef7d4"
              strokeOpacity="0.45"
              strokeWidth="1.4"
              strokeDasharray="2.5 3"
            />
          )}
          <circle
            cx="50"
            cy="50"
            r="33"
            fill="rgba(14, 84, 58, 0.55)"
            stroke="#4ee6ab"
            strokeOpacity={isMidRank ? '0.8' : '0.45'}
            strokeWidth="1.6"
          />
          {/* 4-point Compass Star */}
          <path
            d="M50 14 L58 42 L86 50 L58 58 L50 86 L42 58 L14 50 L42 42 Z"
            fill="rgba(42, 184, 129, 0.7)"
            stroke="#c4ffea"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          {/* Diagonal minor points */}
          <path
            d="M27 27 L45 45 M73 27 L55 45 M27 73 L45 55 M73 73 L55 55"
            stroke="#8cf5cb"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {/* Inner Flame Eye */}
          <path
            d="M50 39 C55 45, 55 55, 50 61 C45 55, 45 45, 50 39 Z"
            fill="#e3fff4"
          />
        </svg>
      );

    case 'yellow':
      // Yellow King — Carcosa Sun Crown & Triskelion Sign
      return (
        <svg
          className="suit-crest-svg"
          viewBox="0 0 100 100"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {isHighRank && (
            <circle
              cx="50"
              cy="50"
              r="43"
              stroke="#ffe699"
              strokeOpacity="0.48"
              strokeWidth="1.4"
              strokeDasharray="4 2"
            />
          )}
          {isMidRank && (
            <circle
              cx="50"
              cy="54"
              r="31"
              stroke="#f5c242"
              strokeOpacity="0.4"
              strokeWidth="1.3"
            />
          )}
          {/* Crown of Carcosa spires */}
          <path
            d="M26 42 L33 22 L44 35 L50 16 L56 35 L67 22 L74 42 Z"
            fill="rgba(219, 158, 28, 0.75)"
            stroke="#fff0bd"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          {/* Solar Medallion */}
          <circle
            cx="50"
            cy="58"
            r="20"
            fill="rgba(148, 102, 14, 0.78)"
            stroke="#ffe699"
            strokeWidth="2"
          />
          {/* Stylized Yellow Sign spirals */}
          <path
            d="M50 45 C57 45, 61 51, 57 57 C54 61, 49 60, 50 56 M50 71 C43 71, 39 65, 43 59 M38 55 C41 49, 48 48, 52 52"
            stroke="#fff5d6"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="50" cy="58" r="2.8" fill="#fff9e6" />
        </svg>
      );
  }
};
