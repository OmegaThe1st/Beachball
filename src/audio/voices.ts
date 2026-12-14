/** How a sound sits in the world: from the left or right, and how loud it arrives. */
export interface Placement {
  pan: number;    // -1 (left) to 1 (right)
  volume: number; // 0 to 1
}

interface Tone {
  from: number;    // Hz at the start
  to: number;      // Hz at the end
  seconds: number;
  gain: number;
  type?: OscillatorType;
  delay?: number;  // seconds from now
}

interface Hiss {
  filter: BiquadFilterType;
  from: number;    // Hz of the filter at the start
  to?: number;     // and at the end
  q?: number;
  attack?: number; // seconds to full volume. 0 = a hit
  seconds: number;
  gain: number;
  delay?: number;
}

const SILENT = 0.0001; // exponential fades cannot reach 0
const NOISE_SECONDS = 2;
const NOISE_SAMPLE_RATE = 44100;

/**
 * The two building blocks of every short sound: a tone that slides in pitch (the body of a hit) and filtered
 * noise (a slap, sand, air). Works with any audio context, so sounds can also be rendered without speakers.
 */
export class Voices {
  readonly noise: AudioBuffer;

  constructor(
    readonly context: BaseAudioContext,
    private readonly output: AudioNode,
  ) {
    this.noise = createBuffer(NOISE_SECONDS, NOISE_SAMPLE_RATE, (samples) => {
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    });
  }

  tone(place: Placement, { from, to, seconds, gain, type = 'sine', delay = 0 }: Tone): void {
    const start = this.context.currentTime + delay;
    const oscillator = new OscillatorNode(this.context, { type, frequency: from });
    oscillator.frequency.exponentialRampToValueAtTime(to, start + seconds);
    oscillator.connect(this.envelope(place, start, 0.002, seconds, gain));
    oscillator.start(start);
    oscillator.stop(start + seconds);
  }

  hiss(place: Placement, { filter, from, to = from, q = 0.7, attack = 0.001, seconds, gain, delay = 0 }: Hiss): void {
    const start = this.context.currentTime + delay;
    const source = new AudioBufferSourceNode(this.context, { buffer: this.noise, loop: true });
    const shape = new BiquadFilterNode(this.context, { type: filter, frequency: from, Q: q });
    shape.frequency.exponentialRampToValueAtTime(to, start + seconds);
    source.connect(shape).connect(this.envelope(place, start, attack, seconds, gain));
    source.start(start, Math.random() * NOISE_SECONDS); // a different piece of noise each time
    source.stop(start + seconds);
  }

  /** A referee's whistle: a high tone that the pea inside makes flutter. */
  whistle(place: Placement, seconds: number, gain: number, delay = 0): void {
    const start = this.context.currentTime + delay;
    const end = start + seconds;
    const volume = new GainNode(this.context, { gain: 0 });
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(gain * place.volume, start + 0.02);
    volume.gain.setValueAtTime(gain * place.volume, end - 0.04);
    volume.gain.linearRampToValueAtTime(0, end);
    volume.connect(new StereoPannerNode(this.context, { pan: place.pan })).connect(this.output);

    const pea = new OscillatorNode(this.context, { frequency: 34 });
    const flutter = new GainNode(this.context, { gain: 110 });
    pea.connect(flutter);
    for (const frequency of [2650, 2810]) {
      const tone = new OscillatorNode(this.context, { type: 'sine', frequency });
      flutter.connect(tone.frequency);
      tone.connect(volume);
      tone.start(start);
      tone.stop(end);
    }
    pea.start(start);
    pea.stop(end);
  }

  private envelope(place: Placement, start: number, attack: number, seconds: number, gain: number): AudioNode {
    const peak = Math.max(gain * place.volume, SILENT);
    const volume = new GainNode(this.context, { gain: 0 });
    volume.gain.setValueAtTime(SILENT, start);
    volume.gain.exponentialRampToValueAtTime(peak, start + attack);
    volume.gain.exponentialRampToValueAtTime(SILENT, start + seconds);
    volume.connect(new StereoPannerNode(this.context, { pan: place.pan })).connect(this.output);
    return volume;
  }
}

/** Needs no audio context, so it can also run before the browser allows sound. */
export function createBuffer(seconds: number, sampleRate: number, fill: (samples: Float32Array) => void): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.round(seconds * sampleRate), sampleRate });
  fill(buffer.getChannelData(0));
  return buffer;
}
