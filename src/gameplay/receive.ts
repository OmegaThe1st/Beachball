import * as THREE from 'three';
import { stepBall } from '../physics/ballPhysics';
import { BallState, Point3, launchBall } from '../physics/ballState';
import { RECEIVE, TOUCH_LOCKOUT_SECONDS } from './actionConfig';
import { findClosestApproach } from './ballPrediction';
import { flightSeconds, velocityToArrive } from './launchSolver';
import { ContactEvent, ContactVerdict, PlayerState, canTouch, forwardOf, sideSign } from './playerState';

const { lerp, clamp } = THREE.MathUtils;

/** Starts a receive if one was pressed. The press may have waited in the queue, which counts as time gone by. */
export function tryStartReceive(player: PlayerState): boolean {
  const pressAge = player.commands.take('receive');
  if (pressAge === null) return false;
  player.action = { kind: 'receive', elapsed: pressAge, reach: new THREE.Vector3() };
  return true;
}

/**
 * Runs one frame of a receive. The platform is out; the pass happens at the moment the ball is closest
 * to it. Returns what happened if there was a contact.
 */
export function updateReceive(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const { action } = player;
  if (action.kind !== 'receive') return null;

  if (canTouch(player, ball)) {
    const approach = findClosestApproach(
      ball,
      platformPoint(player),
      player.velocity,
      RECEIVE.timing.tooLate,
      RECEIVE.timing.tooEarly,
    );
    const canReach = approach.offset.length() <= RECEIVE.maxReach;
    if (canReach) action.reach.copy(approach.offset); // the arms start going to the ball

    const lead = action.elapsed + approach.time;
    const arrivesThisFrame = approach.time <= deltaSeconds;
    if (canReach && arrivesThisFrame && lead >= RECEIVE.timing.tooLate && lead <= RECEIVE.timing.tooEarly) {
      stepBall(ball, Math.max(approach.time, 0)); // bring the ball to the exact moment of contact
      return pass(player, ball, approach.offset, lead);
    }
  }

  action.elapsed += deltaSeconds;
  if (action.elapsed > RECEIVE.timing.tooEarly) {
    player.action = { kind: 'recover', remaining: RECEIVE.recoverySeconds.whiff };
  }
  return null;
}

/** The middle of the forearms, in the world. */
function platformPoint(player: PlayerState): THREE.Vector3 {
  const forward = forwardOf(player.yaw);
  return new THREE.Vector3(
    player.position.x + forward.x * RECEIVE.platform.forward,
    player.position.y + RECEIVE.platform.height,
    player.position.z + forward.z * RECEIVE.platform.forward,
  );
}

function pass(player: PlayerState, ball: BallState, offset: THREE.Vector3, lead: number): ContactEvent {
  const positioning = ratePositioning(offset.length());
  const timing = rateTiming(lead);
  const quality = positioning * timing;

  const sign = sideSign(player.half);
  const from = ball.position;
  const to: Point3 = { x: RECEIVE.target.x, y: RECEIVE.target.height, z: sign * RECEIVE.target.netDistance };
  let apex = lerp(RECEIVE.apexHeight.worst, RECEIVE.apexHeight.best, quality);

  // Each mistake has its own look, so a bad pass tells the player what went wrong:
  // early drops short, late comes off flat, and a poorly positioned ball glances off to the side it was on.
  if (isEarly(lead)) {
    const covered = 1 - RECEIVE.earlyShortfall * (1 - timing);
    to.x = lerp(from.x, to.x, covered);
    to.z = lerp(from.z, to.z, covered);
  } else {
    apex -= RECEIVE.lateApexLoss * (1 - timing);
  }
  const glance = RECEIVE.deflection * (1 - positioning);
  to.x += offset.x * glance;
  to.z += offset.z * glance;
  to.z = sign * Math.max(to.z * sign, RECEIVE.minNetDistance);

  const velocity = velocityToArrive(from, to, flightSeconds(from.y, apex, to.y));
  const along = Math.hypot(velocity.x, velocity.z) || 1;
  launchBall(ball, velocity, {
    x: (-velocity.z / along) * RECEIVE.backspin,
    y: 0,
    z: (velocity.x / along) * RECEIVE.backspin,
  });

  ball.lastTouch = { kind: 'receive', half: player.half, by: player };
  player.touchLockout = TOUCH_LOCKOUT_SECONDS;
  player.action = { kind: 'recover', remaining: RECEIVE.recoverySeconds.contact };
  const event: ContactEvent = {
    kind: 'receive',
    position: from.clone(),
    quality,
    positioning,
    timing,
    lead,
    verdict: judge(positioning, timing, quality, lead),
  };
  player.lastContact = event;
  return event;
}

function ratePositioning(distance: number): number {
  const missed = clamp((distance - RECEIVE.perfectRadius) / (RECEIVE.maxReach - RECEIVE.perfectRadius), 0, 1);
  return lerp(1, RECEIVE.qualityAtMaxReach, missed);
}

function rateTiming(lead: number): number {
  const { tooLate, perfectFrom, perfectTo, tooEarly } = RECEIVE.timing;
  const off = isEarly(lead)
    ? (lead - perfectTo) / (tooEarly - perfectTo)
    : Math.max((perfectFrom - lead) / (perfectFrom - tooLate), 0);
  return lerp(1, RECEIVE.qualityAtTimingEdge, clamp(off, 0, 1));
}

function isEarly(lead: number): boolean {
  return lead > RECEIVE.timing.perfectTo;
}

function judge(positioning: number, timing: number, quality: number, lead: number): ContactVerdict {
  if (quality >= 0.85) return 'perfect';
  if (quality >= 0.6) return 'good';
  if (positioning < timing) return 'stretched';
  return isEarly(lead) ? 'early' : 'late';
}
