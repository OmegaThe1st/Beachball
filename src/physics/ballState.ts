import * as THREE from 'three';
import { BALL_RADIUS, GRAVITY, HALF_LENGTH, HALF_WIDTH } from '../world/constants';

/**
 * inFlight: in the air (including small bounces)
 * grounded: touching the sand and still sliding
 * settled:  at rest on the sand
 * guided:   in a player's hands (a set, or a serve before the toss). The action moves it, so physics leaves it alone
 */
export type BallPhase = 'inFlight' | 'grounded' | 'settled' | 'guided';

/** Which half of the court. The human is on the +Z half, the AI on the -Z half. */
export type CourtHalf = 'human' | 'ai';

/** Any object with x, y, z (a THREE.Vector3 qualifies, and so does a plain {x, y, z}). */
export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/** Where the ball first touched the sand since the last reset. */
export interface BallLanding {
  position: THREE.Vector3;
  /** True if any part of the ball overlapped the court (touching a line counts as in). */
  inBounds: boolean;
  half: CourtHalf;
}

/** The last time a player played the ball. A new object for every touch, so touches can be told apart. */
export interface BallTouch {
  kind: 'serve' | 'receive' | 'set' | 'spike' | 'block';
  half: CourtHalf;
  by: object | null; // the player, only ever compared. null = a debug ball
  number: number;    // which of the team's three touches it is. 0 = a serve or a block, which do not count
  isTip?: boolean;   // a spike played softly with the fingers
}

/** A sideways push that keeps changing direction, so the ball swerves. It never changes the height or the timing. */
export interface BallFloat {
  elapsed: number;  // seconds since the launch
  start: number;    // the ball flies straight until then
  strength: number; // the strongest push, in m/s^2
  rate: number;     // radians per second: how quickly the push changes direction
  phase: number;    // radians: where in its back and forth the push begins, which decides the way it swerves
}

/**
 * Everything physics knows about the ball. No meshes or rendering in here:
 * the visual just reads this, and gameplay systems can read or modify it.
 */
export interface BallState {
  position: THREE.Vector3;        // center of the ball, in meters
  velocity: THREE.Vector3;        // meters per second
  angularVelocity: THREE.Vector3; // direction = spin axis, length = radians per second
  radius: number;
  phase: BallPhase;
  isTouchingNet: boolean;         // true while overlapping the net
  netContactCount: number;        // how many separate net touches since the last reset
  landing: BallLanding | null;    // null until the first sand contact
  isOverCourt: boolean;           // live: is the ball above the court area right now
  float: BallFloat | null;        // null for a normal flight. Ends at the next hit, the net or the sand
  dip: number;                    // extra pull downward (m/s^2) on a topspin serve. Ends like the float
  lastTouch: BallTouch | null;    // null until a player touches it. Physics ignores this
}

/** How hard the ball is pulled down right now. Everything that predicts its height has to use this, not GRAVITY. */
export function pullOn({ dip }: BallState): number {
  return GRAVITY + dip;
}

/**
 * Is a ball of this radius, centered at (x, z), overlapping the court when seen from above?
 * The court rectangle is grown by one radius, so a ball touching a line counts as over the court.
 */
export function isFootprintOverCourt(x: number, z: number, radius: number): boolean {
  return Math.abs(x) <= HALF_WIDTH + radius && Math.abs(z) <= HALF_LENGTH + radius;
}

export function createBallState(position: Point3, radius: number = BALL_RADIUS): BallState {
  return {
    position: new THREE.Vector3(position.x, position.y, position.z),
    velocity: new THREE.Vector3(),
    angularVelocity: new THREE.Vector3(),
    radius,
    phase: 'inFlight',
    isTouchingNet: false,
    netContactCount: 0,
    landing: null,
    isOverCourt: isFootprintOverCourt(position.x, position.z, radius),
    float: null,
    dip: 0,
    lastTouch: null,
  };
}

/** Puts the ball at `position` at rest and clears the landing, net and touch records. Gravity takes over next step. */
export function resetBall(state: BallState, position: Point3): void {
  state.position.set(position.x, position.y, position.z);
  state.velocity.set(0, 0, 0);
  state.angularVelocity.set(0, 0, 0);
  state.phase = 'inFlight';
  state.isTouchingNet = false;
  state.netContactCount = 0;
  state.landing = null;
  state.float = null;
  state.dip = 0;
  state.lastTouch = null;
  state.isOverCourt = isFootprintOverCourt(position.x, position.z, state.radius);
}

/**
 * Gives the ball a new velocity and spin from wherever it is now. This is the one entry point
 * future gameplay (serve, set, spike...) will use: same physics, different numbers.
 * It does not clear the landing or net records; use resetBall for a fresh start.
 * The flight is a normal one. For a floating or dipping ball, set `float` or `dip` afterwards.
 */
export function launchBall(
  state: BallState,
  velocity: Point3,
  angularVelocity: Point3 = { x: 0, y: 0, z: 0 },
): void {
  state.velocity.set(velocity.x, velocity.y, velocity.z);
  state.angularVelocity.set(angularVelocity.x, angularVelocity.y, angularVelocity.z);
  state.phase = 'inFlight';
  state.float = null;
  state.dip = 0;
}
