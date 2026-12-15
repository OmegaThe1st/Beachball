import { Placement, Voices } from './voices';

/**
 * What each thing on the court sounds like. Everything is made from code, there are no sound files.
 * `quality` and `strength` go from 0 to 1. A clean hit is bright and full, a bad one dull and flat.
 */
export const HIT_SOUNDS = {
  serve(voices: Voices, at: Placement, quality: number): void {
    voices.tone(at, { from: 260, to: 110, seconds: 0.12, gain: 0.5 });
    voices.hiss(at, { filter: 'bandpass', from: 900 + 1100 * quality, seconds: 0.05, gain: 0.3 + 0.5 * quality });
  },

  receive(voices: Voices, at: Placement, quality: number): void {
    voices.tone(at, { from: 230 + 60 * quality, to: 120, seconds: 0.11, gain: 0.45 + 0.15 * quality });
    voices.hiss(at, { filter: 'lowpass', from: 700 + 700 * quality, seconds: 0.045, gain: 0.35 });
  },

  /** Fingertips: soft and short. Uneven hands touch the ball twice. */
  set(voices: Voices, at: Placement, quality: number): void {
    const tap = (delay: number, gain: number): void => {
      voices.tone(at, { from: 420, to: 260, seconds: 0.06, gain: 0.22 * gain, delay });
      voices.hiss(at, { filter: 'bandpass', from: 1500, seconds: 0.03, gain: 0.22 * gain, delay });
    };
    tap(0, 1);
    if (quality < 0.5) tap(0.045, 0.8);
  },

  /** The loudest sound of the game. The slap is what tells a clean hit from a poor one. */
  spike(voices: Voices, at: Placement, quality: number): void {
    voices.tone(at, { from: 210, to: 55, seconds: 0.17, gain: 0.6 + 0.3 * quality });
    voices.tone(at, { from: 480, to: 330, seconds: 0.07, gain: 0.25 * quality, type: 'triangle' });
    voices.hiss(at, { filter: 'bandpass', from: 1000 + 1500 * quality, to: 700, seconds: 0.07, gain: 0.4 + 1.1 * quality });
  },

  /** A quiet tap where everyone expects the slap. */
  tip(voices: Voices, at: Placement, quality: number): void {
    voices.tone(at, { from: 380, to: 220, seconds: 0.07, gain: 0.28 });
    voices.hiss(at, { filter: 'bandpass', from: 1100 + 500 * quality, seconds: 0.03, gain: 0.28 });
  },

  /** Two hands, so two slaps almost at once. */
  block(voices: Voices, at: Placement, quality: number): void {
    voices.tone(at, { from: 190, to: 70, seconds: 0.14, gain: 0.5 + 0.3 * quality });
    for (const delay of [0, 0.014]) {
      voices.hiss(at, { filter: 'bandpass', from: 800 + 900 * quality, seconds: 0.05, gain: 0.35 + 0.6 * quality, delay });
    }
  },
};

/** The ball dropping on the sand. */
export function playSandImpact(voices: Voices, at: Placement, strength: number): void {
  voices.tone(at, { from: 110, to: 45, seconds: 0.14, gain: 0.7 * strength });
  voices.hiss(at, { filter: 'lowpass', from: 1400, to: 300, seconds: 0.2, gain: 0.5 * strength });
}

/** The ball in the net: a soft rustle of the mesh. The tape on top gives a short knock as well. */
export function playNet(voices: Voices, at: Placement, strength: number, isTape: boolean): void {
  voices.hiss(at, { filter: 'bandpass', from: 1500, to: 600, q: 1.2, attack: 0.012, seconds: 0.28, gain: 0.5 * strength });
  if (isTape) voices.tone(at, { from: 340, to: 190, seconds: 0.07, gain: 0.35 });
}

export function playFootstep(voices: Voices, at: Placement, strength: number): void {
  const pitch = 450 + Math.random() * 250; // no two steps alike
  voices.hiss(at, { filter: 'lowpass', from: pitch, to: 250, attack: 0.012, seconds: 0.09, gain: 0.45 * strength });
}

/** Both feet, or the whole body, landing in the sand. */
export function playBodyLanding(voices: Voices, at: Placement, strength: number): void {
  voices.tone(at, { from: 85, to: 45, seconds: 0.12, gain: 0.35 * strength });
  voices.hiss(at, { filter: 'lowpass', from: 900, to: 250, attack: 0.01, seconds: 0.16 + 0.2 * strength, gain: 0.35 * strength });
}
