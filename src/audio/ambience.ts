import { Voices, createBuffer } from './voices';

/** expectant: clapping along before a set point. */
export type CrowdMood = 'quiet' | 'expectant' | 'cheering';

const WAVES_GAIN = 0.05;
const WAVE_SECONDS = [7.3, 11.9]; // two swells that never line up, so the sea does not sound like a loop
const VOICES_GAIN = 0.5;
const CLAPS_GAIN = 1.2;
const DUCKED = 0.3; // while the game is paused

const CROWD = { seconds: 5, voices: 45, clappers: 14, sampleRate: 22050 };

// Made while the page loads, because it takes long enough to be noticed during the first click.
const cheerBuffer = createCheer();
const clapsBuffer = createClaps();

/** The sounds that never stop: the sea, and the crowd, which only gets louder and quieter. */
export class Ambience {
  private readonly volume: GainNode;
  private readonly voices: GainNode;
  private readonly claps: GainNode;
  private mood: CrowdMood = 'quiet';
  private isDucked = false;

  constructor(
    private readonly context: BaseAudioContext,
    noise: Voices['noise'],
    output: AudioNode,
  ) {
    this.volume = new GainNode(context);
    this.volume.connect(output);
    this.startSea(noise);
    this.voices = this.startLoop(cheerBuffer, 'lowpass', 2600);
    this.claps = this.startLoop(clapsBuffer, 'bandpass', 1500);
  }

  setMood(mood: CrowdMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    const now = this.context.currentTime;
    for (const { gain } of [this.voices, this.claps]) gain.cancelScheduledValues(now);
    if (mood === 'cheering') {
      // Breaks out at once, then settles while the players still celebrate.
      this.voices.gain.setTargetAtTime(VOICES_GAIN, now, 0.12);
      this.voices.gain.setTargetAtTime(VOICES_GAIN * 0.12, now + 1.5, 0.9);
      this.claps.gain.setTargetAtTime(CLAPS_GAIN, now + 0.2, 0.25);
      this.claps.gain.setTargetAtTime(CLAPS_GAIN * 0.3, now + 2.5, 1.2);
      return;
    }
    this.voices.gain.setTargetAtTime(0, now, 0.5);
    this.claps.gain.setTargetAtTime(mood === 'expectant' ? CLAPS_GAIN * 0.45 : 0, now, 0.6);
  }

  setDucked(isDucked: boolean): void {
    if (isDucked === this.isDucked) return;
    this.isDucked = isDucked;
    this.volume.gain.setTargetAtTime(isDucked ? DUCKED : 1, this.context.currentTime, 0.1);
  }

  private startSea(noise: AudioBuffer): void {
    for (const seconds of WAVE_SECONDS) {
      const source = new AudioBufferSourceNode(this.context, { buffer: noise, loop: true, playbackRate: 5 / seconds });
      const shape = new BiquadFilterNode(this.context, { type: 'lowpass', frequency: 650 });
      const swell = new GainNode(this.context, { gain: WAVES_GAIN });
      const rise = new OscillatorNode(this.context, { frequency: 1 / seconds });
      rise.connect(new GainNode(this.context, { gain: WAVES_GAIN * 0.7 })).connect(swell.gain);
      source.connect(shape).connect(swell).connect(this.volume);
      source.start();
      rise.start();
    }
  }

  /** Plays a buffer around and around, silent for now. Returns its volume. */
  private startLoop(buffer: AudioBuffer, filter: BiquadFilterType, frequency: number): GainNode {
    const source = new AudioBufferSourceNode(this.context, { buffer, loop: true });
    const volume = new GainNode(this.context, { gain: 0 });
    source.connect(new BiquadFilterNode(this.context, { type: filter, frequency })).connect(volume).connect(this.volume);
    source.start();
    return volume;
  }
}

/** Many people shouting at different pitches and moments. The end runs into the start, so it loops without a gap. */
function createCheer(): AudioBuffer {
  return createBuffer(CROWD.seconds, CROWD.sampleRate, (samples) => {
    for (let person = 0; person < CROWD.voices; person++) {
      const start = Math.floor(Math.random() * samples.length);
      const length = Math.floor((0.7 + Math.random() * 1.3) * CROWD.sampleRate);
      const pitch = 190 + Math.random() * 330;
      const rise = 0.15 + Math.random() * 0.3; // "wooo" goes up, then falls again
      const loudness = (0.5 + Math.random() * 0.5) * 0.09;
      let turn = 0;
      for (let i = 0; i < length; i++) {
        const progress = i / length;
        const swell = Math.sin(Math.PI * progress);
        turn += (2 * Math.PI * pitch * (1 + rise * swell)) / CROWD.sampleRate;
        const shout = Math.sin(turn) + 0.6 * Math.sin(2 * turn) + 0.35 * Math.sin(3 * turn) + 0.15 * Math.sin(5 * turn);
        const breath = (Math.random() * 2 - 1) * 0.5;
        samples[(start + i) % samples.length] += (shout + breath) * swell * loudness;
      }
    }
  });
}

/** People clapping, each at their own speed. Everyone fits a whole number of claps into the loop. */
function createClaps(): AudioBuffer {
  return createBuffer(CROWD.seconds, CROWD.sampleRate, (samples) => {
    const length = Math.floor(0.03 * CROWD.sampleRate);
    for (let person = 0; person < CROWD.clappers; person++) {
      const count = Math.round(CROWD.seconds * (3 + Math.random() * 2));
      const offset = Math.random();
      const loudness = 0.3 + Math.random() * 0.4;
      for (let clap = 0; clap < count; clap++) {
        const at = (clap + offset + (Math.random() - 0.5) * 0.15 + count) / count;
        const start = Math.floor(at * samples.length);
        for (let i = 0; i < length; i++) {
          samples[(start + i) % samples.length] += (Math.random() * 2 - 1) * Math.exp((-6 * i) / length) * loudness;
        }
      }
    }
  });
}
