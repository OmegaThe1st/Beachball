import * as THREE from 'three';
import { forwardOf, PlayerRole } from '../gameplay/playerState';
import { LEFT, RIGHT } from './playerRig';

/**
 * The start screen's idle, as numbers for the animator: how the body stands and where the hands and the ball are.
 * Points are meters from the feet, along the world's axes.
 */
export interface ShowcaseFrame {
  drop: number;   // m the hips are lower than standing
  tilt: number;   // radians the chest leans forward
  twist: number;  // radians the chest turns, positive toward the player's left
  elbowsForward: number; // 0..1, 1 for hands overhead, as in a set
  readonly pelvisShift: THREE.Vector3;
  readonly hands: [THREE.Vector3, THREE.Vector3];
}

// A pose in the player's own frame: side (+ = right), up, ahead.
interface Stance {
  drop: number;
  tilt: number;
  twist: number;
  ball: readonly [number, number, number];
  leftHand: readonly [number, number, number];
  rightHand: readonly [number, number, number];
}

const GRIP = 0.15; // m from the ball's center to a hand on its side

// Relaxed and upright, the ball in front of the chest in both hands.
const SETTER: Stance = {
  drop: 0.05, tilt: 0.06, twist: 0,
  ball: [0, 1.04, 0.3],
  leftHand: [-GRIP, 1.03, 0.28],
  rightHand: [GRIP, 1.03, 0.28],
};
// Athletic: knees bent, weight forward, the ball against the left hip under one hand, the hitting arm loose.
const SPIKER: Stance = {
  drop: 0.11, tilt: 0.2, twist: 0.08,
  ball: [-0.34, 0.95, 0.05],
  leftHand: [-0.34 - GRIP + 0.02, 0.99, 0.03],
  rightHand: [0.26, 0.84, 0.1],
};
// The spiker now and then lowers the ball in front, in both hands, and sinks into a ready position.
const SPIKER_READY: Stance = {
  drop: 0.24, tilt: 0.45, twist: 0,
  ball: [0, 0.74, 0.42],
  leftHand: [-GRIP, 0.74, 0.4],
  rightHand: [GRIP, 0.74, 0.4],
};

const IDLE = {
  roleRate: 3,                      // per second, the change from one role's stance to the other's
  sway: { side: 0.025, perSecond: 0.13 },  // the weight going from foot to foot
  bob: { tilt: 0.02, perSecond: 0.21 },
  turn: { twist: 0.04, perSecond: 0.09 },
  hands: { wander: 0.012, perSecond: 0.37 }, // small changes in the grip
  // Moves now and then, a random wait apart, in seconds.
  wait: { from: 3.5, to: 7 },
  toss: { seconds: 1, push: 0.12, height: 0.5, release: 0.18, catchAt: 0.8, spin: 9 },
  regrip: { seconds: 0.7, spin: 4 },
  // A set to itself: ball up overhead, push it straight up, take it back in the set window, then down to the chest.
  set: {
    seconds: 2.3, raise: 0.45, push: { from: 0.45, to: 0.6, height: 0.14 }, settle: 0.9, catchAt: 1.5,
    cushion: { depth: 0.07, to: 1.75 }, lower: 0.55, height: 1.2, spin: 2, leanBack: 0.08,
  },
  ready: { seconds: 2.6, ease: 0.55 },
  shoulders: { seconds: 1.3, twist: 0.16, armUp: 0.22, armBack: 0.16 },
  glance: { from: 4, to: 8, seconds: { from: 1.4, to: 2.4 } },
};

/** Where the eyes go: the camera, or now and then down the sideline toward the net. */
const CAMERA_GAZE = new THREE.Vector3(-0.8, 1.55, 4.4); // from the feet: about where the camera is
const COURT_GAZE = new THREE.Vector3(-4.5, 1, 9);

// Where the ball and the hands go for the setter's set: above the forehead, the hands around the back of the ball.
const SET_HANDS = { ball: [0, 1.84, 0.16], left: [-0.13, 1.8, 0.08], right: [0.13, 1.8, 0.08] } as const;

type Move = 'toss' | 'set' | 'regrip' | 'ready' | 'shoulders';
const SETTER_MOVES: readonly Move[] = ['toss', 'set', 'set', 'regrip'];
const SPIKER_MOVES: readonly Move[] = ['ready', 'shoulders', 'regrip'];

const smooth = (from: number, to: number, value: number) => THREE.MathUtils.smoothstep(value, from, to);
const between = ([from, to]: readonly [number, number]) => from + Math.random() * (to - from);

/**
 * The idle of the start screen's character, by role: weight going from foot to foot, small changes in the grip,
 * a look at the court now and then, and a move every few seconds (the setter tosses and catches the ball, the
 * spiker sinks into a ready position or rolls the shoulders). A change of role blends from one stance to the other.
 */
export class ShowcaseIdle {
  readonly frame: ShowcaseFrame = {
    drop: 0, tilt: 0, twist: 0, elbowsForward: 0,
    pelvisShift: new THREE.Vector3(),
    hands: [new THREE.Vector3(), new THREE.Vector3()],
  };
  /** The ball, from the feet. */
  readonly ball = new THREE.Vector3();
  /** How the ball spins in the hands, as an angular velocity. */
  readonly ballSpin = new THREE.Vector3();
  /** What the head looks at, in world space. */
  readonly gaze = new THREE.Vector3();

  role: PlayerRole = 'setter';
  private spikerAmount = 0;
  private time = 0;
  private move: Move | null = null;
  private moveTime = 0;
  private moveRole: PlayerRole = 'setter';
  private nextMove = between([IDLE.wait.from, IDLE.wait.to]);
  private glanceLeft = 0;
  private nextGlance = between([IDLE.glance.from, IDLE.glance.to]);
  private readonly local = { ball: [0, 0, 0], left: [0, 0, 0], right: [0, 0, 0] };

  /** Starts over in the stance of `role`, with no move under way. */
  reset(role: PlayerRole): void {
    this.role = role;
    this.spikerAmount = role === 'spiker' ? 1 : 0;
    this.move = null;
    this.glanceLeft = 0;
  }

  update(feet: THREE.Vector3, yaw: number, deltaSeconds: number): void {
    this.time += deltaSeconds;
    const wanted = this.role === 'spiker' ? 1 : 0;
    this.spikerAmount += (wanted - this.spikerAmount) * (1 - Math.exp(-IDLE.roleRate * deltaSeconds));
    this.updateMoves(deltaSeconds);

    // The two stances, blended, and the spiker's ready position over that.
    const spiker = this.spikerAmount;
    const ready = this.move === 'ready' ? this.readyAmount() * (this.moveRole === 'spiker' ? spiker : 0) : 0;
    const blend = (pick: (stance: Stance) => number) =>
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(pick(SETTER), pick(SPIKER), spiker), pick(SPIKER_READY), ready);
    const point = (target: number[], pick: (stance: Stance) => readonly [number, number, number]) => {
      for (let axis = 0; axis < 3; axis += 1) target[axis] = blend((stance) => pick(stance)[axis]);
    };
    const { local, frame } = this;
    point(local.ball, (stance) => stance.ball);
    point(local.left, (stance) => stance.leftHand);
    point(local.right, (stance) => stance.rightHand);
    frame.drop = blend((stance) => stance.drop);
    frame.tilt = blend((stance) => stance.tilt) + IDLE.bob.tilt * Math.sin(2 * Math.PI * IDLE.bob.perSecond * this.time);
    frame.twist = blend((stance) => stance.twist) + IDLE.turn.twist * Math.sin(2 * Math.PI * IDLE.turn.perSecond * this.time);
    const sway = IDLE.sway.side * Math.sin(2 * Math.PI * IDLE.sway.perSecond * this.time);

    // Small changes in the grip move the ball and the hands together.
    const wander = IDLE.hands.wander;
    const wanderSide = wander * Math.sin(2 * Math.PI * IDLE.hands.perSecond * this.time);
    const wanderUp = wander * Math.sin(2 * Math.PI * IDLE.hands.perSecond * 0.77 * this.time + 1.3);
    for (const each of [local.ball, local.left, local.right]) {
      each[0] += wanderSide;
      each[1] += wanderUp;
    }
    this.ballSpin.set(0, 0, 0);
    frame.elbowsForward = 0;
    this.applyMove(yaw);
    const forward = forwardOf(yaw);
    const toWorld = (out: THREE.Vector3, [side, up, ahead]: number[]) =>
      out.set(-forward.z * side + forward.x * ahead, up, forward.x * side + forward.z * ahead);
    toWorld(this.ball, local.ball);
    toWorld(frame.hands[LEFT], local.left);
    toWorld(frame.hands[RIGHT], local.right);
    toWorld(frame.pelvisShift, [sway, 0, 0]);

    // The eyes: the camera, or now and then the court.
    this.gaze.copy(CAMERA_GAZE).add(feet);
    this.nextGlance -= deltaSeconds;
    this.glanceLeft -= deltaSeconds;
    if (this.nextGlance <= 0) {
      this.glanceLeft = between([IDLE.glance.seconds.from, IDLE.glance.seconds.to]);
      this.nextGlance = this.glanceLeft + between([IDLE.glance.from, IDLE.glance.to]);
    }
    if (this.glanceLeft > 0) this.gaze.copy(COURT_GAZE);
    if (frame.elbowsForward > 0.3) this.gaze.copy(this.ball).add(feet); // eyes on the ball while setting
  }

  private updateMoves(deltaSeconds: number): void {
    if (this.move !== null) {
      this.moveTime += deltaSeconds;
      if (this.moveTime >= IDLE[this.move].seconds) {
        this.move = null;
        this.nextMove = between([IDLE.wait.from, IDLE.wait.to]);
      }
      return;
    }
    this.nextMove -= deltaSeconds;
    if (this.nextMove > 0) return;
    const moves = this.role === 'spiker' ? SPIKER_MOVES : SETTER_MOVES;
    this.move = moves[Math.floor(Math.random() * moves.length)];
    this.moveRole = this.role;
    this.moveTime = 0;
  }

  /** 0..1 for the ready position: sink, hold, come back up. */
  private readyAmount(): number {
    const { seconds, ease } = IDLE.ready;
    const t = this.moveTime;
    return smooth(0, ease, t) * (1 - smooth(seconds - ease, seconds, t));
  }

  /** Adds the move under way to the stance, in the player's own frame. */
  private applyMove(yaw: number): void {
    const { local, frame, move, moveTime } = this;
    // A move fades with its own role's stance, so a change of role in the middle of one stays smooth.
    const weight = this.moveRole === 'spiker' ? this.spikerAmount : 1 - this.spikerAmount;
    if (move === 'toss') {
      // Push up, let go, wait with the hands up, catch and give a little.
      const { seconds, push, height, release, catchAt, spin } = IDLE.toss;
      const s = moveTime / seconds;
      const flight = THREE.MathUtils.clamp((s - release) / (catchAt - release), 0, 1);
      const handsUp = push * (smooth(0, release, s) + 0.5 * smooth(release, catchAt, s) - 1.5 * smooth(catchAt, 1, s));
      const ballUp = s < release ? push * smooth(0, release, s) : s < catchAt
        ? push + 4 * height * flight * (1 - flight) + 0.5 * push * flight
        : handsUp;
      local.ball[1] += ballUp * weight;
      local.left[1] += handsUp * weight;
      local.right[1] += handsUp * weight;
      if (s > release && s < catchAt) this.spinAround(yaw, spin * weight, 'side');
    } else if (move === 'set') {
      const { seconds, raise, push, settle, catchAt, cushion, lower, height, spin, leanBack } = IDLE.set;
      const t = moveTime;
      const up = smooth(0, raise, t) * (1 - smooth(seconds - lower, seconds, t)) * weight;
      for (let axis = 0; axis < 3; axis += 1) {
        local.ball[axis] = THREE.MathUtils.lerp(local.ball[axis], SET_HANDS.ball[axis], up);
        local.left[axis] = THREE.MathUtils.lerp(local.left[axis], SET_HANDS.left[axis], up);
        local.right[axis] = THREE.MathUtils.lerp(local.right[axis], SET_HANDS.right[axis], up);
      }
      // The hands extend to push, come back, then give a little as they take the ball.
      const dip = smooth(catchAt, (catchAt + cushion.to) / 2, t) * (1 - smooth((catchAt + cushion.to) / 2, cushion.to, t));
      const handsUp = push.height * (smooth(push.from, push.to, t) - smooth(push.to, settle, t)) - cushion.depth * dip;
      const flight = THREE.MathUtils.clamp((t - push.to) / (catchAt - push.to), 0, 1);
      const ballUp = t < push.to ? push.height * smooth(push.from, push.to, t)
        : t < catchAt ? push.height * (1 - flight) + 4 * height * flight * (1 - flight)
        : handsUp;
      local.ball[1] += ballUp * weight;
      local.left[1] += handsUp * weight;
      local.right[1] += handsUp * weight;
      frame.elbowsForward = up;
      frame.tilt -= leanBack * up;
      if (t > push.to && t < catchAt) this.spinAround(yaw, spin * weight, 'side');
    } else if (move === 'regrip') {
      const { seconds, spin } = IDLE.regrip;
      this.spinAround(yaw, spin * Math.sin((Math.PI * moveTime) / seconds) * weight, 'up');
    } else if (move === 'shoulders') {
      // The hitting shoulder rolls back and up, the chest turns with it.
      const { seconds, twist, armUp, armBack } = IDLE.shoulders;
      const wave = Math.sin((Math.PI * moveTime) / seconds) * weight;
      frame.twist -= twist * wave;
      local.right[1] += armUp * wave;
      local.right[2] -= armBack * wave;
    }
  }

  /** Spins the ball about the player's sideways axis (backspin) or the upright one. */
  private spinAround(yaw: number, speed: number, axis: 'side' | 'up'): void {
    const forward = forwardOf(yaw);
    if (axis === 'up') this.ballSpin.set(0, speed, 0);
    else this.ballSpin.set(-forward.z * speed, 0, forward.x * speed);
  }
}
