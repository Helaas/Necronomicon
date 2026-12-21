import { useCallback, useEffect, useState } from 'react';

export type SoundName =
  | 'yourTurn'
  | 'cardPlay'
  | 'trickSweep'
  | 'dynamite'
  | 'special'
  | 'cthulhu'
  | 'roundEnd'
  | 'gameOver'
  | 'toggleOn';

const STORAGE_KEY = 'necronomicon_sound_v1';
const MASTER_GAIN = 0.15;

let enabledCache: boolean | null = null;
let audioCtx: AudioContext | null = null;
let masterGainNode: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let unlockArmed = false;

const listeners = new Set<() => void>();

function readStoredPreference(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

function writeStoredPreference(on: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Ignore storage errors (private browsing / restricted storage)
  }
}

function getAudioContextCtor(): (new () => AudioContext) | null {
  try {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    return win.AudioContext ?? win.webkitAudioContext ?? null;
  } catch {
    return null;
  }
}

function ensureAudioContext(): { ctx: AudioContext; master: GainNode } | null {
  try {
    if (!audioCtx) {
      const Ctor = getAudioContextCtor();
      if (!Ctor) return null;
      audioCtx = new Ctor();
      masterGainNode = audioCtx.createGain();
      masterGainNode.gain.value = MASTER_GAIN;
      masterGainNode.connect(audioCtx.destination);
    }
    return masterGainNode ? { ctx: audioCtx, master: masterGainNode } : null;
  } catch {
    return null;
  }
}

function removeUnlockListeners(): void {
  if (!unlockArmed || typeof window === 'undefined') return;
  try {
    window.removeEventListener('pointerdown', handleFirstGesture, true);
    window.removeEventListener('keydown', handleFirstGesture, true);
  } catch {
    // Ignore
  }
  unlockArmed = false;
}

function handleFirstGesture(): void {
  removeUnlockListeners();
  if (!isSoundEnabled()) return;
  try {
    const bundle = ensureAudioContext();
    if (bundle && bundle.ctx.state !== 'running') {
      void bundle.ctx.resume().catch(() => {});
    }
  } catch {
    // Ignore
  }
}

function armUnlockListenersIfNeeded(): void {
  if (unlockArmed || typeof window === 'undefined' || !isSoundEnabled()) return;
  if (audioCtx && audioCtx.state === 'running') return;
  try {
    window.addEventListener('pointerdown', handleFirstGesture, {
      capture: true,
      passive: true,
    });
    window.addEventListener('keydown', handleFirstGesture, {
      capture: true,
      passive: true,
    });
    unlockArmed = true;
  } catch {
    // Ignore
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.6));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  return buffer;
}

function scheduleTone(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    type: OscillatorType;
    freqStart: number;
    freqEnd?: number;
    startTime: number;
    attack: number;
    duration: number;
    peakGain: number;
    filterFreq?: number;
  }
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freqStart, opts.startTime);
  if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.freqEnd),
      opts.startTime + opts.duration
    );
  }

  gain.gain.setValueAtTime(0.0001, opts.startTime);
  gain.gain.linearRampToValueAtTime(opts.peakGain, opts.startTime + opts.attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.startTime + opts.duration);

  if (opts.filterFreq !== undefined) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(opts.filterFreq, opts.startTime);
    osc.connect(filter);
    filter.connect(gain);
  } else {
    osc.connect(gain);
  }

  gain.connect(dest);
  osc.start(opts.startTime);
  osc.stop(opts.startTime + opts.duration + 0.02);
}

function scheduleNoise(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    filterType: BiquadFilterType;
    freqStart: number;
    freqEnd?: number;
    q?: number;
    startTime: number;
    attack: number;
    duration: number;
    peakGain: number;
  }
): void {
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType;
  filter.frequency.setValueAtTime(opts.freqStart, opts.startTime);
  if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(40, opts.freqEnd),
      opts.startTime + opts.duration
    );
  }
  if (opts.q !== undefined) {
    filter.Q.setValueAtTime(opts.q, opts.startTime);
  }

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, opts.startTime);
  gain.gain.linearRampToValueAtTime(opts.peakGain, opts.startTime + opts.attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.startTime + opts.duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);

  src.start(opts.startTime);
  src.stop(opts.startTime + opts.duration + 0.02);
}

function synthesize(ctx: AudioContext, master: GainNode, name: SoundName): void {
  const now = ctx.currentTime + 0.005;

  switch (name) {
    case 'toggleOn':
      scheduleTone(ctx, master, {
        type: 'sine',
        freqStart: 587.33,
        startTime: now,
        attack: 0.01,
        duration: 0.16,
        peakGain: 0.5,
      });
      scheduleTone(ctx, master, {
        type: 'triangle',
        freqStart: 880,
        startTime: now + 0.07,
        attack: 0.012,
        duration: 0.22,
        peakGain: 0.4,
      });
      break;

    case 'yourTurn':
      // Soft occult bell
      scheduleTone(ctx, master, {
        type: 'sine',
        freqStart: 659.25,
        startTime: now,
        attack: 0.012,
        duration: 0.44,
        peakGain: 0.55,
      });
      scheduleTone(ctx, master, {
        type: 'triangle',
        freqStart: 987.77,
        startTime: now,
        attack: 0.015,
        duration: 0.3,
        peakGain: 0.18,
      });
      break;

    case 'cardPlay':
      // Short papery tick + gentle table tap
      scheduleNoise(ctx, master, {
        filterType: 'bandpass',
        freqStart: 1500,
        freqEnd: 900,
        q: 1.6,
        startTime: now,
        attack: 0.005,
        duration: 0.075,
        peakGain: 0.55,
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        freqStart: 165,
        freqEnd: 92,
        startTime: now,
        attack: 0.005,
        duration: 0.055,
        peakGain: 0.35,
      });
      break;

    case 'trickSweep':
      // Low hushed whoosh across the felt
      scheduleNoise(ctx, master, {
        filterType: 'bandpass',
        freqStart: 620,
        freqEnd: 200,
        q: 1.2,
        startTime: now,
        attack: 0.08,
        duration: 0.36,
        peakGain: 0.5,
      });
      break;

    case 'dynamite':
      // Muffled deep boom
      scheduleTone(ctx, master, {
        type: 'sine',
        freqStart: 112,
        freqEnd: 34,
        startTime: now,
        attack: 0.012,
        duration: 0.48,
        peakGain: 0.9,
      });
      scheduleNoise(ctx, master, {
        filterType: 'lowpass',
        freqStart: 280,
        freqEnd: 75,
        startTime: now,
        attack: 0.015,
        duration: 0.45,
        peakGain: 0.65,
      });
      break;

    case 'special':
      // Quiet arcane shimmer
      scheduleTone(ctx, master, {
        type: 'triangle',
        freqStart: 523.25,
        freqEnd: 554.37,
        startTime: now,
        attack: 0.025,
        duration: 0.36,
        peakGain: 0.35,
        filterFreq: 1800,
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        freqStart: 783.99,
        startTime: now + 0.05,
        attack: 0.02,
        duration: 0.34,
        peakGain: 0.3,
      });
      break;

    case 'cthulhu':
      // Eerie low dissonant sting
      scheduleTone(ctx, master, {
        type: 'sawtooth',
        freqStart: 65.41,
        freqEnd: 55.0,
        startTime: now,
        attack: 0.04,
        duration: 0.56,
        peakGain: 0.48,
        filterFreq: 260,
      });
      scheduleTone(ctx, master, {
        type: 'triangle',
        freqStart: 69.3,
        freqEnd: 58.27,
        startTime: now + 0.02,
        attack: 0.05,
        duration: 0.54,
        peakGain: 0.42,
        filterFreq: 310,
      });
      break;

    case 'roundEnd': {
      // Small dark minor-ninth chord
      const notes = [293.66, 349.23, 440.0, 659.25];
      notes.forEach((freq, i) => {
        scheduleTone(ctx, master, {
          type: 'triangle',
          freqStart: freq,
          startTime: now + i * 0.055,
          attack: 0.02,
          duration: 0.42,
          peakGain: 0.28,
          filterFreq: 1600,
        });
      });
      break;
    }

    case 'gameOver': {
      // Quiet ritual finale cadence
      const cadence = [293.66, 349.23, 440.0, 587.33];
      cadence.forEach((freq, i) => {
        scheduleTone(ctx, master, {
          type: 'triangle',
          freqStart: freq,
          startTime: now + i * 0.11,
          attack: 0.025,
          duration: 0.72,
          peakGain: 0.3,
          filterFreq: 1800,
        });
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        freqStart: 880.0,
        startTime: now + 0.34,
        attack: 0.03,
        duration: 0.78,
        peakGain: 0.22,
      });
      break;
    }
  }
}

export function isSoundEnabled(): boolean {
  if (enabledCache === null) {
    enabledCache = readStoredPreference();
  }
  return enabledCache;
}

export function setSoundEnabled(on: boolean): void {
  const prev = isSoundEnabled();
  enabledCache = on;
  writeStoredPreference(on);

  if (on) {
    // Unlock/create context inside the user gesture and play the confirmation chime.
    try {
      const bundle = ensureAudioContext();
      if (bundle) {
        if (bundle.ctx.state !== 'running') {
          void bundle.ctx.resume().catch(() => {});
        }
        if (!prev) {
          synthesize(bundle.ctx, bundle.master, 'toggleOn');
        }
        if (bundle.ctx.state === 'running') {
          removeUnlockListeners();
        } else {
          armUnlockListenersIfNeeded();
        }
      }
    } catch {
      // Never break the game on audio failure
    }
  } else {
    removeUnlockListeners();
  }

  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function playSound(name: SoundName): void {
  if (!isSoundEnabled()) return;
  try {
    const bundle = ensureAudioContext();
    if (!bundle) return;
    // Not running: blocked until a gesture, or 'interrupted' on iOS after the page was hidden
    if (bundle.ctx.state !== 'running') {
      void bundle.ctx.resume().catch(() => {});
      armUnlockListenersIfNeeded();
      if (name !== 'toggleOn') return;
    }
    synthesize(bundle.ctx, bundle.master, name);
  } catch {
    // Never break the game on audio failure
  }
}

export function useSoundEnabled(): [boolean, (on: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(() => isSoundEnabled());

  useEffect(() => {
    const sync = () => setEnabledState(isSoundEnabled());
    listeners.add(sync);
    sync();
    if (isSoundEnabled()) {
      armUnlockListenersIfNeeded();
    }
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const update = useCallback((on: boolean) => {
    setSoundEnabled(on);
  }, []);

  return [enabled, update];
}
