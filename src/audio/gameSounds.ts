import * as THREE from 'three';
import { Match } from '../gameplay/match';
import { ContactEvent, PlayerState } from '../gameplay/playerState';
import { BallState, BallTouch, Point3 } from '../physics/ballState';
import { BALL_RADIUS, HALF_LENGTH, HALF_WIDTH, NET_HEIGHT, PLAYER_MAX_SPEED } from '../world/constants';
import { Ambience, CrowdMood } from './ambience';
import { HIT_SOUNDS, playBodyLanding, playFootstep, playNet, playSandImpact } from './hitSounds';
import { Placement, Voices } from './voices';

const WIDTH_OF_SOUND = 0.45;      // how far to the side a ball on the sideline is heard. 1 = only one speaker
const FAR_VOLUME = 0.65;          // at the far baseline, compared with the near one
const MIN_IMPACT_SPEED = 1.2;     // m/s. Softer bounces are silent
const LOUDEST_IMPACT_SPEED = 13;
const REFEREE: Placement = { pan: 0.35, volume: 1 };
const WHISTLE_GAIN = 0.07;
const STORAGE_KEY = 'beachball.sound';

interface Speakers {
  context: AudioContext;
  master: GainNode;
  voices: Voices;
  ambience: Ambience;
}

/**
 * Everything you hear. Contacts are reported by main.ts; the rest is noticed by watching the game's state, which
 * this never changes. Sounds play in real time: slow motion and the hit pause do not stretch them.
 */
export class GameSounds {
  private speakers: Speakers | null = null; // browsers allow sound only after the first click or key press
  private settings = loadSettings();

  private readonly ballVelocity = new THREE.Vector3(); // as it was on the last frame
  private netContactCount = 0;
  private lastTouch: BallTouch | null = null;
  private readonly heights = new Map<PlayerState, number>();
  private wasPoint = false;
  private wasReadyToServe = false;

  constructor() {
    for (const type of ['pointerdown', 'keydown']) {
      window.addEventListener(type, () => this.start(), { capture: true }); // also behind the menu
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.speakers?.context.suspend();
      else void this.speakers?.context.resume();
    });
  }

  get volume(): number {
    return this.settings.volume;
  }

  get isMuted(): boolean {
    return this.settings.isMuted;
  }

  change(settings: Partial<SoundSettings>): void {
    this.settings = { ...this.settings, ...settings };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    if (!this.speakers) return;
    const { context, master } = this.speakers;
    master.gain.setTargetAtTime(this.masterGain, context.currentTime, 0.02);
  }

  /** One hit, to judge the volume by. */
  preview(): void {
    if (this.speakers) HIT_SOUNDS.receive(this.speakers.voices, { pan: 0, volume: 1 }, 1);
  }

  contact({ kind, position, quality }: ContactEvent): void {
    if (this.speakers) HIT_SOUNDS[kind](this.speakers.voices, placeOf(position), quality);
  }

  /** A diving player reaching the sand. */
  diveLanding(player: PlayerState): void {
    if (this.speakers) playBodyLanding(this.speakers.voices, placeOf(player.position), 1);
  }

  /** Once per frame while the game runs, after the ball has moved. */
  updateBall(ball: BallState): void {
    const { position, velocity } = ball;
    const voices = this.speakers?.voices;
    const speed = this.ballVelocity.length();

    if (voices && ball.netContactCount > this.netContactCount) {
      const isTape = position.y > NET_HEIGHT - BALL_RADIUS;
      playNet(voices, placeOf(position), THREE.MathUtils.clamp(speed / LOUDEST_IMPACT_SPEED, 0.2, 1), isTape);
    }

    // Only the sand can stop a low falling ball that nobody touched.
    const impactSpeed = -this.ballVelocity.y;
    const isStopped = velocity.y > this.ballVelocity.y && position.y < BALL_RADIUS * 2;
    const isUntouched = ball.lastTouch === this.lastTouch && ball.phase !== 'guided';
    if (voices && isStopped && isUntouched && impactSpeed > MIN_IMPACT_SPEED) {
      playSandImpact(voices, placeOf(position), Math.min(impactSpeed / LOUDEST_IMPACT_SPEED, 1));
    }

    this.ballVelocity.copy(velocity);
    this.netContactCount = ball.netContactCount;
    this.lastTouch = ball.lastTouch;
  }

  /** @param feetLanded how many feet came down on this frame, as drawn */
  updatePlayer(player: PlayerState, feetLanded: number): void {
    const height = player.position.y;
    const before = this.heights.get(player) ?? 0;
    this.heights.set(player, height);
    if (!this.speakers) return;
    const { voices } = this.speakers;
    const at = placeOf(player.position);
    if (before > 0 && height <= 0) {
      playBodyLanding(voices, at, 0.6);
    } else if (before <= 0 && height > 0) {
      playFootstep(voices, at, 1.6); // pushing off
    } else if (feetLanded > 0) {
      const effort = Math.min(Math.hypot(player.velocity.x, player.velocity.z) / PLAYER_MAX_SPEED, 1);
      playFootstep(voices, at, 0.4 + 0.6 * effort);
    }
  }

  /** The whistle and the crowd. `match` is null outside of a match. */
  updateMatch(match: Match | null, mood: CrowdMood): void {
    const isPoint = match !== null && match.lastPoint !== null;
    const isReadyToServe = match !== null && !isPoint && match.isWaiting;
    if (this.speakers) {
      const { voices, ambience } = this.speakers;
      if (isPoint && !this.wasPoint) {
        const isLast = match.winner !== null;
        voices.whistle(REFEREE, isLast ? 0.3 : 0.45, WHISTLE_GAIN);
        if (isLast) voices.whistle(REFEREE, 1.1, WHISTLE_GAIN, 0.42);
      }
      if (isReadyToServe && !this.wasReadyToServe) voices.whistle(REFEREE, 0.22, WHISTLE_GAIN * 0.8);
      ambience.setMood(mood);
    }
    this.wasPoint = isPoint;
    this.wasReadyToServe = isReadyToServe;
  }

  setPaused(isPaused: boolean): void {
    this.speakers?.ambience.setDucked(isPaused);
  }

  private get masterGain(): number {
    return this.isMuted ? 0 : this.volume ** 2; // squared, because hearing is not linear
  }

  private start(): void {
    if (this.speakers) {
      if (this.speakers.context.state === 'suspended') void this.speakers.context.resume();
      return;
    }
    const context = new AudioContext({ latencyHint: 'interactive' });
    const master = new GainNode(context, { gain: this.masterGain });
    const limiter = new DynamicsCompressorNode(context, { threshold: -10, ratio: 8, attack: 0.002, release: 0.12 });
    limiter.connect(master).connect(context.destination); // loud moments together must not distort
    const voices = new Voices(context, limiter);
    this.speakers = { context, master, voices, ambience: new Ambience(context, voices.noise, limiter) };
  }
}

function placeOf({ x, z }: Point3): Placement {
  const nearness = THREE.MathUtils.clamp((z + HALF_LENGTH) / (2 * HALF_LENGTH), 0, 1);
  return {
    pan: THREE.MathUtils.clamp((x / HALF_WIDTH) * WIDTH_OF_SOUND, -1, 1),
    volume: THREE.MathUtils.lerp(FAR_VOLUME, 1, nearness),
  };
}

interface SoundSettings {
  volume: number; // 0 to 1
  isMuted: boolean;
}

function loadSettings(): SoundSettings {
  const saved = localStorage.getItem(STORAGE_KEY);
  return { volume: 0.7, isMuted: false, ...(saved ? (JSON.parse(saved) as Partial<SoundSettings>) : {}) };
}
