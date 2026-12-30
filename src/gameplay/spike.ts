import * as THREE from 'three';
import { stepBall } from '../physics/ballPhysics';
import { BallState, CourtHalf, Point3, launchBall } from '../physics/ballState';
import { GRAVITY, NET_HEIGHT, SPIKE_LINE_DISTANCE } from '../world/constants';
import { SET, SPIKE, SetPosition, SetTempo, TIP, TOUCH_LOCKOUT_SECONDS } from './actionConfig';
import { secondsToFallTo } from './ballPrediction';
import { followCurve } from './curve';
import { flightSeconds, secondsToClear, velocityToArrive } from './launchSolver';
import {
  ApproachPath,
  ApproachPoint,
  ContactEvent,
  ContactVerdict,
  PlayerState,
  SetChoice,
  SpikeAction,
  Swing,
  canTouch,
  dutyOf,
  recordTouch,
  sideSign,
} from './playerState';

const { lerp, clamp } = THREE.MathUtils;

const JUMP_SPEED = Math.sqrt(2 * GRAVITY * SPIKE.jump.height);
/** Seconds from takeoff to the top of the jump, which is when the ball should be hit. */
export const SECONDS_TO_PEAK = JUMP_SPEED / GRAVITY;
/** Seconds from takeoff to landing. */
export const AIR_SECONDS = 2 * SECONDS_TO_PEAK;

/**
 * Starts the approach if the spiker pressed for it and the teammate has chosen a set. From here on it
 * runs by itself: to the chosen position, in the chosen tempo's time. If the setter changes the
 * choice afterwards, the spiker still goes for the old one.
 */
export function tryStartSpike(player: PlayerState, ball: BallState): boolean {
  if (dutyOf(player, ball) !== 'spiker') return false;
  const choice = availableSet(player, ball);
  if (choice === null || player.commands.take('spike') === null) return false;

  const groundSeconds = SPIKE.groundSeconds[choice.tempo];
  // Too far to get there in time: take off on time anyway, short of the spot.
  const run = takeoffSpot(player, choice)
    .sub(player.position)
    .clampLength(0, SPIKE.maxApproachSpeed * groundSeconds);

  const takeoff = run.add(player.position);

  player.action = {
    kind: 'spike',
    position: choice.position,
    tempo: choice.tempo,
    elapsed: 0,
    groundSeconds,
    path: planApproach(player, takeoff, groundSeconds, SPIKE.firstStep[choice.tempo], SPIKE.jump.forwardSpeed),
    takeoff,
    swing: null,
  };
  return true;
}

/** Moves the player through the approach, the jump and the landing. Returns the hit at the moment it happens. */
export function updateSpike(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const { action } = player;
  if (action.kind !== 'spike') return null;

  // The first press in the air swings or tips. All others do nothing, instead of waiting to start another approach.
  for (const command of ['spike', 'tip'] as const) {
    for (let age = player.commands.take(command); age !== null; age = player.commands.take(command)) {
      if (action.swing !== null || secondsSinceTakeoff(action) < 0) continue;
      action.swing = planSwing(player, action, ball, age, command === 'tip');
    }
  }
  const contact = action.swing && updateSwing(player, action, action.swing, ball, deltaSeconds);
  moveThroughJump(player, action, deltaSeconds);
  return contact;
}

function moveThroughJump(player: PlayerState, action: SpikeAction, deltaSeconds: number): void {
  const { position, velocity } = player;
  action.elapsed += deltaSeconds;
  const jumpZ = -sideSign(player.half) * SPIKE.jump.forwardSpeed;
  const airTime = secondsSinceTakeoff(action);
  if (airTime < 0) {
    followPath(player, action.path, action.elapsed);
    return;
  }

  const time = Math.min(airTime, AIR_SECONDS);
  position.copy(action.takeoff);
  position.z += jumpZ * time;
  position.y = Math.max(JUMP_SPEED * time - 0.5 * GRAVITY * time * time, 0);
  velocity.set(0, 0, jumpZ); // ground speed only: the time alone decides the height
  if (airTime >= AIR_SECONDS) {
    position.y = 0;
    velocity.multiplyScalar(SPIKE.landingSpeedKept);
    player.action = { kind: 'recover', remaining: SPIKE.recoverySeconds };
  }
}

/** Puts a body where the approach has it, `elapsed` seconds after its start and before its takeoff. */
export function followPath({ position, velocity }: Pick<PlayerState, 'position' | 'velocity'>, path: ApproachPath, elapsed: number): void {
  const next = path.findIndex((point) => point.at > elapsed);
  const from = path[next - 1];
  const to = path[next];
  for (const axis of ['x', 'z'] as const) {
    const now = followCurve(
      from.position[axis],
      from.velocity[axis],
      to.position[axis],
      to.velocity[axis],
      to.at - from.at,
      elapsed - from.at,
    );
    position[axis] = now.position;
    velocity[axis] = now.velocity;
  }
}

/** Lays out the slow, slow, fast rhythm: little ground at first, most of it in the long gathering stride. */
export function planApproach(
  player: PlayerState,
  takeoff: THREE.Vector3,
  groundSeconds: number,
  { time, distance }: { time: number; distance: number }, // the shares of the first step
  forwardSpeed: number, // of the jump
): ApproachPath {
  const start: ApproachPoint = { at: 0, position: player.position.clone(), velocity: player.velocity.clone() };
  const toNet = new THREE.Vector3(0, 0, -sideSign(player.half));
  const run = new THREE.Vector3().subVectors(takeoff, start.position);

  // The last bit bends toward the net, so a run from the side still jumps forward.
  const { min, max } = SPIKE.plantDistance;
  const plantDistance = THREE.MathUtils.clamp(run.length() * 0.3, min, max);
  const intoPlant = run.clone().clampLength(0, 0.9).add(toNet).normalize();
  const plantAt = groundSeconds - SPIKE.plantSeconds;
  const plantPosition = takeoff.clone().addScaledVector(intoPlant, -plantDistance);

  const way = new THREE.Vector3().subVectors(plantPosition, start.position);
  const firstAt = plantAt * time;
  // Someone already running that way keeps some of their speed instead of braking for the slow step.
  const carried = way.lengthSq() > 1e-6 ? (start.velocity.dot(way) / way.lengthSq()) * firstAt * 0.55 : 0;
  const share = Math.max(distance, Math.min(carried, 0.5));
  const firstPosition = start.position.clone().addScaledVector(way, share);

  return [
    start,
    { at: firstAt, position: firstPosition, velocity: way.clone().multiplyScalar((1.2 * share) / firstAt) },
    { at: plantAt, position: plantPosition, velocity: way.clone().multiplyScalar((1 - share) / (plantAt - firstAt)) },
    { at: groundSeconds, position: takeoff, velocity: toNet.multiplyScalar(forwardSpeed) },
  ];
}

/** Works out, at the moment of the press, whether the hand will meet the ball, when and where. The same for a tip. */
function planSwing(
  player: PlayerState,
  action: SpikeAction,
  ball: BallState,
  pressAge: number,
  isTip: boolean,
): Swing {
  const airTime = secondsSinceTakeoff(action);
  const swing: Swing = {
    elapsed: pressAge,
    contactAt: SPIKE.whiffSwingSeconds,
    point: contactPoint(player),
    offset: new THREE.Vector3(),
    lead: 0,
    touch: ball.lastTouch,
    miss: 'early',
    hasHit: false,
    isTip,
  };
  if (ball.landing !== null) swing.miss = 'late';
  if (!canTouch(player, ball) || ball.lastTouch?.kind !== 'set') return swing;

  const { fromFeet, passing, offset, arrival } = predictBallPassing(player, action, ball);
  swing.offset.copy(offset);
  swing.lead = pressAge + arrival;

  const { tooLate, tooEarly } = SPIKE.timing[action.tempo];
  const contactAt = Math.max(swing.lead, SPIKE.minSwingSeconds, pressAge);
  const untilContact = contactAt - pressAge;
  if (swing.lead > tooEarly) swing.miss = 'early';
  else if (swing.lead < tooLate) swing.miss = 'late';
  else if (swing.offset.length() > SPIKE.maxReach || airTime + untilContact >= AIR_SECONDS) swing.miss = 'reach';
  else {
    swing.miss = null;
    swing.contactAt = contactAt;
    swing.point.copy(fromFeet).addScaledVector(passing, untilContact);
  }
  return swing;
}

interface BallPassing {
  fromFeet: THREE.Vector3; // where the ball is now, measured from the player's feet
  passing: THREE.Vector3;  // its velocity as the player sees it
  arrival: number;         // seconds until it is closest to the hand's usual place
  offset: THREE.Vector3;   // how far from that place it then is
}

/**
 * How the ball will pass a player who is in the air. Gravity pulls the ball and the jumping player
 * equally, so seen from the player the ball moves in a straight line and its closest point to the
 * hand's usual place follows directly.
 */
export function predictBallPassing(player: PlayerState, action: SpikeAction, ball: BallState): BallPassing {
  const fromFeet = new THREE.Vector3().subVectors(ball.position, player.position);
  const passing = new THREE.Vector3(
    ball.velocity.x,
    ball.velocity.y - (JUMP_SPEED - GRAVITY * secondsSinceTakeoff(action)),
    ball.velocity.z + sideSign(player.half) * SPIKE.jump.forwardSpeed,
  );
  const offset = fromFeet.clone().sub(contactPoint(player));
  const arrival = -offset.dot(passing) / Math.max(passing.lengthSq(), 1e-6);
  return { fromFeet, passing, arrival, offset: offset.addScaledVector(passing, arrival) };
}

function updateSwing(
  player: PlayerState,
  action: SpikeAction,
  swing: Swing,
  ball: BallState,
  deltaSeconds: number,
): ContactEvent | null {
  const untilContact = swing.contactAt - swing.elapsed;
  swing.elapsed += deltaSeconds;
  if (swing.miss !== null || swing.hasHit || untilContact > deltaSeconds) return null;

  // Something else may have played the ball since the press (a debug reset, for example).
  if (ball.lastTouch !== swing.touch || !canTouch(player, ball)) {
    swing.miss = 'reach';
    return null;
  }
  stepBall(ball, Math.max(untilContact, 0)); // bring the ball to the exact moment of contact
  swing.hasHit = true;
  return hit(player, action.tempo, swing, ball);
}

/** Sends the ball over the net, as well as the body and the press deserve. */
function hit(player: PlayerState, tempo: SetTempo, swing: Swing, ball: BallState): ContactEvent {
  const alignment = rateAlignment(swing.offset.length());
  const height = rateHeight(ball.position.y);
  const sync = alignment * height;
  const { early, late } = timingError(swing.lead, tempo, sync);
  const timing = lerp(1, SPIKE.qualityAtTimingEdge, Math.max(early, late));
  const quality = sync * timing;

  const from = ball.position.clone();
  const contact: SpikeContact = { offsetX: swing.offset.x, alignment, quality, early, late };
  if (swing.isTip) launchTip(player, ball, contact);
  else launchSpike(player, ball, contact);

  recordTouch(ball, player, 'spike').isTip = swing.isTip;
  player.touchLockout = TOUCH_LOCKOUT_SECONDS;
  const event: ContactEvent = {
    kind: swing.isTip ? 'tip' : 'spike',
    position: from,
    quality,
    positioning: sync,
    timing,
    lead: swing.lead,
    verdict: judge(quality, timing, alignment, height, early > 0),
  };
  player.lastContact = event;
  return event;
}

/** How the hand met the ball, from 0 to 1, except for the sideways offset in meters. */
interface SpikeContact {
  offsetX: number;
  alignment: number;
  quality: number;
  early: number;
  late: number;
}

/**
 * Like a pass, every mistake has its own look. Early floats long, late is driven down toward the net, off-center
 * glances to the side it was on, and everything that costs quality costs speed.
 */
function launchSpike(player: PlayerState, ball: BallState, contact: SpikeContact): void {
  const { offsetX, alignment, quality, early, late } = contact;
  const from = ball.position;
  const target = shotTarget(player.half, from.x, aimOf(player));
  const to: Point3 = {
    x: target.x + offsetX * SPIKE.deflection * (1 - alignment),
    y: ball.radius,
    z: target.z - sideSign(player.half) * SPIKE.earlyOvershoot * early,
  };
  // The same speed whichever way it goes, so a longer way takes longer.
  const way = Math.hypot(to.x - from.x, to.z - from.z) / (SPIKE.depth + SET.target.netDistance);
  const seconds = Math.max(
    way * lerp(SPIKE.shotSeconds.worst, SPIKE.shotSeconds.best, quality),
    secondsToClear(from, to, NET_HEIGHT + ball.radius + SPIKE.netClearance),
  );
  const velocity = velocityToArrive(from, to, seconds);
  velocity.y -= SPIKE.lateDrop * late;
  const along = Math.hypot(velocity.x, velocity.z) || 1;
  launchBall(ball, velocity, {
    x: (velocity.z / along) * SPIKE.topspin,
    y: 0,
    z: (-velocity.x / along) * SPIKE.topspin,
  });
}

/** A soft arc that drops just behind the block. A poor one hangs and goes deeper, a late one falls into the net. */
function launchTip(player: PlayerState, ball: BallState, contact: SpikeContact): void {
  const { offsetX, alignment, quality, late } = contact;
  const from = ball.position;
  const sign = sideSign(player.half);
  const best = tipTarget(player.half, from.x, aimOf(player));
  const to: Point3 = {
    x: best.x + offsetX * TIP.deflection * (1 - alignment),
    y: ball.radius,
    z: -sign * lerp(TIP.depth.worst, Math.abs(best.z), quality),
  };
  const apex = from.y + lerp(TIP.rise.worst, TIP.rise.best, quality);
  const velocity = velocityToArrive(from, to, flightSeconds(from.y, apex, to.y));
  velocity.y -= TIP.lateDrop * late * late; // squared, so a slightly late one still gets over
  launchBall(ball, velocity, { x: -sign * TIP.spin, y: 0, z: 0 });
}

/** The way a shot goes in world x: toward the sideline at -x, straight, or toward the one at +x. */
export type Aim = -1 | 0 | 1;

/** Where a clean spike hit at `fromX` comes down on the other side. */
export function shotTarget(half: CourtHalf, fromX: number, aim: Aim): { x: number; z: number } {
  const sign = sideSign(half);
  if (aim === 0) return { x: fromX, z: -sign * SPIKE.depth };
  return { x: aim * SPIKE.angled.x, z: -sign * SPIKE.angled.depth };
}

/** Where a clean tip made at `fromX` comes down on the other side. */
export function tipTarget(half: CourtHalf, fromX: number, aim: Aim): { x: number; z: number } {
  const sign = sideSign(half);
  if (aim === 0) return { x: fromX, z: -sign * TIP.depth.best };
  return { x: aim * TIP.angled.x, z: -sign * TIP.angled.depth };
}

/** Where along the net a set on its way can be spiked, in world x, or null if no set is coming down. */
export function setArrivalX(ball: BallState): number | null {
  if (ball.landing !== null || ball.lastTouch?.kind !== 'set') return null;
  const fall = secondsToFallTo(ball, SET.target.height);
  return fall === null || fall < 0 ? null : ball.position.x + ball.velocity.x * fall;
}

/** The aims that make a difference. From the side of the court, the near sideline is the same as straight. */
export function usefulAims(fromX: number): Aim[] {
  if (Math.abs(fromX) < SPIKE.angled.x / 2) return [-1, 0, 1];
  return [0, fromX > 0 ? -1 : 1];
}

/**
 * Where the shot goes: toward the sideline at -x, straight, or toward the one at +x. Read at the moment of
 * contact, from the direction being held: a spiker in the air has no other use for it.
 */
export function aimOf({ commands }: PlayerState): Aim {
  if (Math.abs(commands.moveX) < 0.5) return 0;
  return commands.moveX > 0 ? 1 : -1;
}

function rateAlignment(distance: number): number {
  const missed = clamp((distance - SPIKE.perfectRadius) / (SPIKE.maxReach - SPIKE.perfectRadius), 0, 1);
  return lerp(1, SPIKE.qualityAtMaxReach, missed);
}

function rateHeight(height: number): number {
  const { perfect, worst } = SPIKE.contactHeight;
  return lerp(1, SPIKE.qualityAtWorstHeight, clamp((perfect - height) / (perfect - worst), 0, 1));
}

/** How far outside the perfect window the press was, from 0 to 1. Poor synchronization narrows that window. */
function timingError(lead: number, tempo: SetTempo, sync: number): { early: number; late: number } {
  const { tooLate, perfectFrom, perfectTo, tooEarly } = SPIKE.timing[tempo];
  const trim = ((perfectTo - perfectFrom) / 2) * SPIKE.windowLostToPoorSync * (1 - sync);
  const from = perfectFrom + trim;
  const to = perfectTo - trim;
  return {
    early: clamp((lead - to) / (tooEarly - to), 0, 1),
    late: clamp((from - lead) / (from - tooLate), 0, 1),
  };
}

function judge(quality: number, timing: number, alignment: number, height: number, isEarly: boolean): ContactVerdict {
  if (quality >= 0.85) return 'perfect';
  if (quality >= 0.6) return 'good';
  if (timing <= Math.min(alignment, height)) return isEarly ? 'early' : 'late';
  return alignment < height ? 'stretched' : 'low';
}

/** Where the hitting hand meets a perfect set, measured from the feet. */
function contactPoint(player: PlayerState): THREE.Vector3 {
  const sign = sideSign(player.half);
  const armSide = player.handedness === 'right' ? 1 : -1;
  return new THREE.Vector3(sign * armSide * SPIKE.contact.side, SPIKE.contact.height, -sign * SPIKE.contact.forward);
}

/** Seconds since the feet left the sand. Negative = still approaching. */
export function secondsSinceTakeoff(action: SpikeAction): number {
  return action.elapsed - action.groundSeconds;
}

/** The teammate's choice for the pass in the air, or for the set that is already on its way. */
export function availableSet({ teammate }: PlayerState, ball: BallState): SetChoice | null {
  if (teammate === null || ball.landing !== null) return null;
  if (teammate.setChoice !== null) return teammate.setChoice;
  const { lastSet } = teammate;
  return lastSet !== null && lastSet.touch === ball.lastTouch ? lastSet.choice : null;
}

/** Where to wait for the approach: on the spiking line, in front of the chosen position. */
export function approachStart(player: PlayerState, choice: { position: SetPosition }): THREE.Vector3 {
  return takeoffSpot(player, choice).setZ(sideSign(player.half) * SPIKE_LINE_DISTANCE);
}

/**
 * Seconds until the teammate's set comes down to hitting height, or null if none is coming. While the pass
 * is still in the air, it assumes that the setter gets there.
 */
export function secondsUntilHit(
  { teammate }: PlayerState,
  ball: BallState,
  { tempo }: { tempo: SetTempo },
): number | null {
  if (ball.lastTouch?.kind === 'set') return secondsToFallTo(ball, SET.target.height);
  if (teammate === null || teammate.setChoice === null) return null;
  const { action } = teammate;
  const isInHands = action.kind === 'set' && action.phase === 'contact';
  const untilHands = isInHands ? -action.elapsed : secondsToFallTo(ball, SET.hands.height);
  return untilHands === null ? null : untilHands + SET.contactSeconds + SET.flightSeconds[tempo];
}

/** Seconds until the best moment to start the approach. Negative = it has passed. null = no set is coming. */
export function secondsUntilApproach(player: PlayerState, ball: BallState, choice: SetChoice): number | null {
  const untilHit = secondsUntilHit(player, ball, choice);
  return untilHit === null ? null : untilHit - SPIKE.groundSeconds[choice.tempo] - SECONDS_TO_PEAK;
}

/** There is a set to go for, and it is not too late to start. */
export function canStillAttack(player: PlayerState, ball: BallState): boolean {
  const choice = availableSet(player, ball);
  if (choice === null) return false;
  const wait = secondsUntilApproach(player, ball, choice);
  return wait === null || wait >= -SPIKE.missedApproachSeconds;
}

/** Where to leave the sand so the hitting shoulder is behind the ball at the top of the jump. */
export function takeoffSpot(player: PlayerState, choice: { position: SetPosition }): THREE.Vector3 {
  const sign = sideSign(player.half);
  const { x, z } = contactPoint(player);
  return new THREE.Vector3(
    sign * SET.target.x[choice.position] - x,
    0,
    sign * (SET.target.netDistance + SPIKE.jump.forwardSpeed * SECONDS_TO_PEAK) - z,
  );
}

/** Where along the net a spike hit at `fromX` passes over it on the way to its target. */
export function crossingX(fromX: number, target: { x: number; z: number }): number {
  const { netDistance } = SET.target;
  return lerp(fromX, target.x, netDistance / (netDistance + Math.abs(target.z)));
}
