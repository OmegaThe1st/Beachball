import * as THREE from 'three';
import { BallState, BallTouch, CourtHalf } from '../physics/ballState';
import { MAX_TOUCHES, ServeType, SetPosition, SetTempo } from './actionConfig';
import { PlayerCommands } from './commands';

export type PlayerRole = 'setter' | 'spiker';
export type Handedness = 'right' | 'left';

/**
 * ready: hands up, waiting for the pass. contact: the hands are guiding the ball, for `elapsed` seconds.
 * `offset` is how far off-center the ball comes; `meet` is where, measured from the player's feet.
 */
export interface SetAction {
  kind: 'set';
  phase: 'ready' | 'contact';
  elapsed: number;
  offset: THREE.Vector3;
  meet: THREE.Vector3;
}

/** What the setter wants to do with the pass that is in the air. */
export interface SetChoice {
  pass: BallTouch; // the touch this choice belongs to
  position: SetPosition;
  tempo: SetTempo;
  isFixed: boolean; // a basic set, made by a spiker standing in for the setter. Nothing to choose
}

/** A moment of the approach the body passes through. `at` is in seconds since the approach began. */
export interface ApproachPoint {
  at: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
}

/** Where an approach begins, the end of the slow first step, the plant, and the takeoff. */
export type ApproachPath = [ApproachPoint, ApproachPoint, ApproachPoint, ApproachPoint];

/**
 * The hitting arm on its way. Everything is settled when the key is pressed, because the ball and the
 * jump can both be predicted exactly.
 */
export interface Swing {
  elapsed: number;       // seconds since the press
  contactAt: number;     // seconds after the press that the hand gets there
  point: THREE.Vector3;  // where: the ball's center, measured from the player's feet
  offset: THREE.Vector3; // how far the ball comes from the perfect contact point
  lead: number;          // seconds between the press and the ball's arrival
  touch: BallTouch | null; // the set being hit
  /** Why the hand will not meet the ball, or null if it will. */
  miss: 'early' | 'late' | 'reach' | null;
  hasHit: boolean;
  isTip: boolean; // the fingers push the ball instead of the arm swinging through it
}

/**
 * The automatic approach and jump toward the set that was chosen when the spiker pressed.
 * `groundSeconds` after the start the feet leave the sand, at `takeoff`.
 */
export interface SpikeAction {
  kind: 'spike';
  position: SetPosition;
  tempo: SetTempo;
  elapsed: number;
  groundSeconds: number;
  path: ApproachPath;
  takeoff: THREE.Vector3;
  swing: Swing | null; // null until the second press. One per jump
}

/** From the press for a jump to the feet leaving the sand. Times are on the serve's clock. */
export interface ServeLeap {
  at: number;
  takeoffAt: number;
  bodyTime: number; // how far the approach had come (see bodyClock), and how fast it was going
  bodyRate: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
}

/**
 * The run-up and jump of a serve, with the same steps as a spike. Its clock starts at the first press.
 * A topspin serve needs a press to jump: until it comes, the body slows down into its crouch.
 */
export interface ServeJump {
  groundSeconds: number;
  path: ApproachPath;
  takeoff: THREE.Vector3;
  forwardSpeed: number;
  jumpSpeed: number;   // upward, at takeoff
  hitAt: number;       // seconds from the toss leaving the hand to the planned contact
  needsPress: boolean; // the player has to press for the jump, and has not yet
  leap: ServeLeap | null; // the push off the sand after that press
  isHop: boolean;      // the press never came: only a small hop
}

/**
 * hold: ball in hand behind the baseline, free to move along it. lift: the hand carries it up.
 * toss: it is in the air, to be hit on the way down. `elapsed` is seconds in the lift or the toss.
 */
export interface ServeAction {
  kind: 'serve';
  phase: 'hold' | 'lift' | 'toss';
  elapsed: number;
  startZ: number;      // where the player stood at the toss, before the step in
  type: ServeType;     // follows the player's choice until the toss
  jump: ServeJump | null; // the approach and the jump, from the toss on. Null for a standing serve
  tossIn: number | null; // seconds until the ball is tossed by itself, or null without a limit
  touch: BallTouch;    // one for the whole serve, to notice when the ball is taken away
  swing: Swing | null; // null until the second press
}

/**
 * load: legs bending, for as long as the key is `held`. jump: in the air with the hands up.
 * `passed` is how the spike went by the hands: how much of it they covered (negative = it went over)
 * and how far to the side it was, in meters.
 */
export interface BlockAction {
  kind: 'block';
  phase: 'load' | 'jump';
  held: number;
  airTime: number;
  jumpSpeed: number;
  takeoffZ: number;
  passed: { cover: number; offset: number } | null;
}

/**
 * Flying, sliding and getting up again, on one clock. `reach` is where the ball will meet the platform,
 * measured from the platform's usual place.
 */
export interface DiveAction {
  kind: 'dive';
  elapsed: number;
  direction: { x: number; z: number }; // unit vector over the sand
  reach: THREE.Vector3;
}

/** What a player is doing. One thing at a time. */
export type PlayerAction =
  | { kind: 'free' }
  /** Platform out. `reach` is where the ball will meet it, measured from the platform's usual place. */
  | { kind: 'receive'; elapsed: number; reach: THREE.Vector3 }
  | DiveAction
  | SetAction
  | SpikeAction
  | ServeAction
  | BlockAction
  | { kind: 'recover'; remaining: number };

/**
 * How a player reacts to a point, until everyone is placed for the next serve. It only moves and poses the body.
 * `elapsed` starts below zero, so that nobody reacts at once. `slap` is seconds since the hands went up for
 * the high five, or null before that.
 */
export interface Celebration {
  kind: 'highFive' | 'armsUp' | 'fist' | 'headInHands' | 'handsOnKnees';
  elapsed: number;
  slap: number | null;
  isFinal: boolean; // after the last point of the match
}

/** The way back into position after a point. Like a celebration, it is only there between rallies. */
export interface WalkBack {
  to: THREE.Vector3;
  speed: number;     // share of the top speed
  face: THREE.Vector3 | null; // what to look at, or null to look where they are going and then at the net
  isNeeded: boolean; // the next serve has to wait for this player. Anyone else may be steered away by a person
  isDone: boolean;   // there, or a person took over
}

/** The one-word summary of a contact: how good it was or, if it was poor, the main reason. */
export type ContactVerdict =
  | 'perfect'
  | 'good'
  | 'early'
  | 'late'
  | 'stretched'
  | 'free' // a third touch played over the net with the platform, however well
  | 'low' // a spike hit well below the top of the jump
  // What became of a blocked ball: straight back down, slowed down, or off the edge of the hands.
  | 'stuff'
  | 'soft'
  | 'wipe'
  // Where a setter stood, facing the net. Close and deep are measured from the net.
  | 'tooLeft'
  | 'tooRight'
  | 'tooClose'
  | 'tooDeep';

/** A player touched the ball. Effects, feedback and debug tools read this. */
export interface ContactEvent {
  kind: 'serve' | 'receive' | 'set' | 'spike' | 'tip' | 'block';
  position: THREE.Vector3; // the ball's center at contact
  quality: number;         // 0..1, positioning and timing combined
  positioning: number;     // 0..1. For a spike: the synchronization with the set. Always 1 for a serve
  timing: number;          // 0..1. Always 1 for a set, which has no timing. For a block: how much of the ball the hands covered
  lead: number;            // seconds between the press and the ball's arrival. 0 for a set or a block
  verdict: ContactVerdict;
}

/**
 * Everything the game knows about one player. Pure data: the visual (entities/player.ts) only reads
 * it, so leaning and animation can never change where the player really is.
 */
export interface PlayerState {
  position: THREE.Vector3; // between the feet. y is above 0 only during a jump
  velocity: THREE.Vector3; // meters per second over the sand. y is always 0, even in a jump
  yaw: number;             // facing, in radians. See forwardOf
  half: CourtHalf;
  role: PlayerRole;
  handedness: Handedness;  // the hitting arm
  commands: PlayerCommands;
  action: PlayerAction;
  teammate: PlayerState | null;
  setChoice: SetChoice | null; // only while this player can set the ball
  lastSet: { touch: BallTouch; choice: SetChoice } | null; // the set this player last made
  movementScale: number;   // 1 = full speed. Actions lower it while they hold the player
  touchLockout: number;    // seconds until this player may touch the ball again
  lastContact: ContactEvent | null;
  serveType: ServeType;    // the player's choice, kept from serve to serve
  celebration: Celebration | null; // only between rallies
  walkBack: WalkBack | null;       // only between rallies, after the celebration
  isHoldingBall: boolean;          // both hands are on the dead ball, or reaching for it
}

export function createPlayerState(half: CourtHalf, role: PlayerRole, x: number, z: number): PlayerState {
  return {
    position: new THREE.Vector3(x, 0, z),
    velocity: new THREE.Vector3(),
    yaw: yawToNet(half),
    half,
    role,
    handedness: 'right',
    commands: new PlayerCommands(),
    action: { kind: 'free' },
    teammate: null,
    setChoice: null,
    lastSet: null,
    movementScale: 1,
    touchLockout: 0,
    lastContact: null,
    serveType: 'standing',
    celebration: null,
    walkBack: null,
    isHoldingBall: false,
  };
}

/** Puts a player somewhere at rest, facing the net, whatever they were doing. */
export function placePlayer(player: PlayerState, x: number, z: number): void {
  player.position.set(x, 0, z);
  player.velocity.set(0, 0, 0);
  player.yaw = yawToNet(player.half);
  player.action = { kind: 'free' };
  player.touchLockout = 0;
  player.celebration = null;
  player.walkBack = null;
  player.isHoldingBall = false;
  player.commands.moveX = 0;
  player.commands.moveZ = 0;
  player.commands.clearQueue();
}

/** Changes role. Waiting presses are dropped, because the same key means something else in the new role. */
export function setRole(player: PlayerState, role: PlayerRole): void {
  player.role = role;
  player.commands.clearQueue();
}

/**
 * What the player has to do right now. Normally that is their role, but when the setter takes the first
 * ball the two swap: the spiker makes a basic set and the setter attacks it. The swap follows from who
 * touched the ball last, so it ends by itself with the attack or the next ball.
 */
export function dutyOf(player: PlayerState, ball: BallState): PlayerRole {
  const { role, teammate } = player;
  const touch = ball.lastTouch;
  if (touch === null || touch.by === null || teammate === null) return role;
  const [setter, spiker] = role === 'setter' ? [player, teammate] : [teammate, player];
  const isSwapped =
    (touch.kind === 'receive' && touch.number === 1 && touch.by === setter) || (touch.kind === 'set' && touch.by === spiker);
  if (!isSwapped) return role;
  return role === 'setter' ? 'spiker' : 'setter';
}

/** +1 for the human's half (+Z), -1 for the AI's half (-Z). */
export function sideSign(half: CourtHalf): 1 | -1 {
  return half === 'human' ? 1 : -1;
}

/** Writes down that a player played the ball. Every action that hits it has to call this. */
export function recordTouch(ball: BallState, player: PlayerState, kind: BallTouch['kind']): BallTouch {
  const isCounted = kind !== 'serve' && kind !== 'block';
  const number = isCounted ? touchesOf(player, ball) + 1 : 0;
  ball.lastTouch = { kind, half: player.half, by: player, number };
  return ball.lastTouch;
}

/** How many of its three touches the player's team has used. */
export function touchesOf({ half }: PlayerState, { lastTouch }: BallState): number {
  return lastTouch?.half === half ? lastTouch.number : 0;
}

/** Only one touch is left, so the ball has to go over the net now. */
export function isThirdTouchNext(player: PlayerState, ball: BallState): boolean {
  return ball.landing === null && touchesOf(player, ball) === MAX_TOUCHES - 1;
}

/**
 * The ball is live, on the player's own side, and someone else touched it last: nobody plays it twice in a row,
 * and a team has three touches.
 * A block does not count as a touch, so the blocker may play the ball again.
 * A team may not play its own serve: one that stays on its side of the net is lost.
 */
export function canTouch(player: PlayerState, ball: BallState): boolean {
  const isOnOwnSide = ball.position.z * sideSign(player.half) > 0;
  const isLive = ball.landing === null && ball.phase !== 'guided';
  const isOwnTouch = ball.lastTouch?.by === player && ball.lastTouch.kind !== 'block';
  const isOwnServe = ball.lastTouch?.kind === 'serve' && ball.lastTouch.half === player.half;
  return isOnOwnSide && isLive && !isOwnTouch && !isOwnServe && touchesOf(player, ball) < MAX_TOUCHES && player.touchLockout <= 0;
}

/** The yaw that faces straight at the net. */
export function yawToNet(half: CourtHalf): number {
  return half === 'human' ? 0 : Math.PI;
}

/**
 * Unit vector the player faces, on the ground plane. Yaw 0 faces -Z (up the screen); positive yaw
 * turns toward -X (screen left). This matches Three.js: rotation.y = yaw turns a model the same way.
 */
export function forwardOf(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** The yaw that faces along the ground direction (x, z). The opposite of forwardOf. */
export function yawToward(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

/** Wraps an angle into [-PI, PI], so differences always go the short way around. */
export function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
