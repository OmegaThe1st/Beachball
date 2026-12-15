import * as THREE from 'three';
import { floatDrift, stepBall } from '../physics/ballPhysics';
import { BallFloat, BallState, CourtHalf, Point3, launchBall, resetBall } from '../physics/ballState';
import { GRAVITY, HALF_LENGTH, HALF_WIDTH, NET_HEIGHT } from '../world/constants';
import { SERVE, TOUCH_LOCKOUT_SECONDS } from './actionConfig';
import { secondsToFallTo } from './ballPrediction';
import { followCurve } from './curve';
import { flightSeconds, secondsToClear, velocityToArrive } from './launchSolver';
import { ContactEvent, ContactVerdict, PlayerState, ServeAction, Swing, placePlayer, recordTouch, sideSign } from './playerState';

const { lerp, clamp, smoothstep } = THREE.MathUtils;

/** Where a player stands to serve, before aiming. */
export function serveSpot(half: CourtHalf): THREE.Vector3 {
  const sign = sideSign(half);
  return new THREE.Vector3(sign * SERVE.start.x, 0, sign * (HALF_LENGTH + SERVE.start.behindLine));
}

/** Puts the ball in a player's hands behind the baseline, whatever either was doing. Starts a rally. */
export function startServe(player: PlayerState, ball: BallState): void {
  const spot = serveSpot(player.half);
  placePlayer(player, spot.x, spot.z);
  resetBall(ball, fromFeet(player, SERVE.hold));
  ball.phase = 'guided';
  const touch = recordTouch(ball, player, 'serve');
  player.action = { kind: 'serve', phase: 'hold', elapsed: 0, startZ: player.position.z, touch, swing: null };
}

/**
 * Runs one frame of a serve. The first press tosses the ball, the second hits it as it comes down.
 * Returns the hit at the moment it happens.
 */
export function updateServe(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const { action } = player;
  if (action.kind !== 'serve') return null;

  // Something else took the ball away (a debug launch or another server, for example).
  if (ball.lastTouch !== action.touch) {
    player.action = { kind: 'free' };
    return null;
  }
  if (action.phase === 'hold') {
    if (player.commands.take('serve') === null) {
      // The player moves after this, so the ball goes where the hands will be.
      const hands = fromFeet(player, SERVE.hold);
      ball.position.set(hands.x, hands.y, hands.z).addScaledVector(player.velocity, deltaSeconds);
      ball.velocity.copy(player.velocity);
      return null;
    }
    action.phase = 'lift';
  }
  if (action.phase === 'lift') {
    liftBall(player, action, ball, deltaSeconds);
    return null;
  }
  return followToss(player, action, ball, deltaSeconds);
}

/** The hand carries the ball up along a smooth curve that ends with the speed of the toss. */
function liftBall(player: PlayerState, action: ServeAction, ball: BallState, deltaSeconds: number): void {
  // Presses this early are a nervous double tap, so they do nothing.
  while (player.commands.take('serve') !== null);

  const release = fromFeet(player, SERVE.release);
  const contact = fromFeet(player, SERVE.contact);
  contact.z -= sideSign(player.half) * SERVE.step.distance;
  const toss = velocityToArrive(release, contact, flightSeconds(release.y, SERVE.tossHeight, contact.y));

  const remaining = SERVE.liftSeconds - action.elapsed;
  action.elapsed += deltaSeconds;
  if (deltaSeconds < remaining) {
    const { position, velocity } = ball;
    for (const axis of ['x', 'y', 'z'] as const) {
      const next = followCurve(position[axis], velocity[axis], release[axis], toss[axis], remaining, deltaSeconds);
      position[axis] = next.position;
      velocity[axis] = next.velocity;
    }
    return;
  }
  ball.position.set(release.x, release.y, release.z);
  launchBall(ball, toss);
  action.phase = 'toss';
  action.elapsed = 0;
  action.startZ = player.position.z;
}

function followToss(player: PlayerState, action: ServeAction, ball: BallState, deltaSeconds: number): ContactEvent | null {
  for (let age = player.commands.take('serve'); age !== null; age = player.commands.take('serve')) {
    if (action.swing === null) action.swing = planSwing(player, action, ball, age);
  }

  const { swing } = action;
  let contact: ContactEvent | null = null;
  if (swing) {
    const untilContact = swing.contactAt - swing.elapsed;
    swing.elapsed += deltaSeconds;
    if (swing.miss === null && !swing.hasHit && untilContact <= deltaSeconds) {
      stepBall(ball, Math.max(untilContact, 0)); // bring the ball to the exact moment of contact
      swing.hasHit = true;
      contact = hit(player, swing, ball);
    }
  }

  // One step into the court on the way to the ball.
  action.elapsed += deltaSeconds;
  const { from, seconds, distance } = SERVE.step;
  const stepped = smoothstep(action.elapsed, from, from + seconds) * distance;
  player.position.z = action.startZ - sideSign(player.half) * stepped;

  const isOver = swing ? swing.elapsed > swing.contactAt + SERVE.followThroughSeconds : ball.landing !== null;
  if (isOver) player.action = { kind: 'recover', remaining: SERVE.recoverySeconds };
  return contact;
}

/** Where and when the hand meets the falling ball. Null = far too early, which does not count as a swing. */
function planSwing(player: PlayerState, action: ServeAction, ball: BallState, pressAge: number): Swing | null {
  const fall = secondsToFallTo(ball, SERVE.contact.height);
  const lead = pressAge + (fall ?? -Infinity);
  if (lead > SERVE.timing.tooEarly) return null;

  const usual = fromFeet(player, SERVE.contact);
  const swing: Swing = {
    elapsed: pressAge,
    contactAt: pressAge + SERVE.minSwingSeconds,
    point: new THREE.Vector3(usual.x, usual.y, usual.z).sub(player.position),
    offset: new THREE.Vector3(),
    lead,
    touch: action.touch,
    miss: 'late',
    hasHit: false,
    isTip: false,
  };
  if (lead < SERVE.timing.tooLate || ball.landing !== null) return swing;

  swing.miss = null;
  swing.contactAt = Math.max(lead, SERVE.minSwingSeconds, pressAge);
  const untilContact = swing.contactAt - pressAge;
  if (fall !== null) swing.point.y -= fallPast(ball, fall, untilContact);
  return swing;
}

/** How far below the usual contact height a late swing meets the ball. */
function fallPast(ball: BallState, fall: number, untilContact: number): number {
  const heightAt = (t: number): number => ball.velocity.y * t - 0.5 * GRAVITY * t * t;
  return Math.max(heightAt(fall) - heightAt(untilContact), 0);
}

/** A flat, spinless ball straight ahead. A perfect one floats. Early grazes the top of the net, late goes into it. */
function hit(player: PlayerState, swing: Swing, ball: BallState): ContactEvent {
  const { tooLate, perfectFrom, perfectTo, tooEarly } = SERVE.timing;
  const early = clamp((swing.lead - perfectTo) / (tooEarly - perfectTo), 0, 1);
  const late = clamp((perfectFrom - swing.lead) / (perfectFrom - tooLate), 0, 1);
  const isPerfect = swing.lead >= SERVE.perfect.from && swing.lead <= SERVE.perfect.to;
  const clean = lerp(1, SERVE.qualityAtTimingEdge, Math.max(early, late));
  const quality = isPerfect ? 1 : clean * SERVE.bestWithoutPerfect;

  const verdict = isPerfect ? 'perfect' : judge(clean, early > 0);
  const isGraze = verdict === 'early';

  const sign = sideSign(player.half);
  const from = ball.position;
  const to: Point3 = { x: from.x, y: ball.radius, z: -sign * (isGraze ? SERVE.graze.depth : SERVE.depth) };
  const clearance = isGraze ? -SERVE.graze.overlap : SERVE.netClearance;
  const flattest = secondsToClear(from, to, NET_HEIGHT + ball.radius + clearance);
  // A graze is not slowed down for its poor quality, because a slower ball would arc over the net.
  const usual = lerp(SERVE.flightSeconds.worst, SERVE.flightSeconds.best, quality);
  const seconds = isGraze ? flattest : Math.max(usual, flattest);
  const velocity = velocityToArrive(from, to, seconds);
  velocity.y -= SERVE.lateDrop * late * late; // squared, so a slightly late hit still clears the tape
  launchBall(ball, velocity, { x: -sign * SERVE.spin, y: 0, z: 0 });
  if (isPerfect) ball.float = pickFloat(from.x, seconds);

  player.touchLockout = TOUCH_LOCKOUT_SECONDS;
  const event: ContactEvent = {
    kind: 'serve',
    position: from.clone(),
    quality,
    positioning: 1,
    timing: quality,
    lead: swing.lead,
    verdict,
  };
  player.lastContact = event;
  return event;
}

/** A random swerve, so nobody can know which way it goes. One that would carry the ball out goes the other way. */
function pickFloat(x: number, seconds: number): BallFloat {
  const { start, strength, period, sidelineMargin } = SERVE.float;
  const rate = (2 * Math.PI) / period;
  const float: BallFloat = { elapsed: 0, start, strength, rate, phase: Math.random() * 2 * Math.PI };
  const drift = floatDrift(float, seconds);
  const isLeavingCourt = Math.abs(x + drift) > HALF_WIDTH - sidelineMargin && drift * x > 0;
  if (isLeavingCourt) float.phase += Math.PI; // the exact mirror image
  return float;
}

function judge(quality: number, isEarly: boolean): ContactVerdict {
  if (quality >= 0.6) return 'good';
  return isEarly ? 'early' : 'late';
}

/** A place in the world, given from the feet: `side` is toward the hitting arm, `forward` toward the net. */
export function fromFeet(
  player: Pick<PlayerState, 'position' | 'half' | 'handedness'>,
  place: { side: number; forward: number; height: number },
): Point3 {
  const sign = sideSign(player.half);
  const armSide = player.handedness === 'right' ? 1 : -1;
  return {
    x: player.position.x + sign * armSide * place.side,
    y: player.position.y + place.height,
    z: player.position.z - sign * place.forward,
  };
}
