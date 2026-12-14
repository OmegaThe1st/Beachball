import * as THREE from 'three';
import { stepBall } from '../physics/ballPhysics';
import { BallState, Point3, launchBall } from '../physics/ballState';
import { NET_HEIGHT, NET_THICKNESS } from '../world/constants';
import { DIVE, FREE_BALL, RECEIVE, TOUCH_LOCKOUT_SECONDS } from './actionConfig';
import { findClosestApproach, secondsToFallTo } from './ballPrediction';
import { flightSeconds, secondsToClear, velocityToArrive } from './launchSolver';
import { ContactEvent, ContactVerdict, PlayerState, canTouch, forwardOf, isThirdTouchNext, recordTouch, sideSign } from './playerState';

const { lerp, clamp } = THREE.MathUtils;

const ABOVE_SAND = 0.02; // meters

/** How well the ball came onto the platform, with the scores from 0 to 1. */
interface PlatformTouch {
  offset: THREE.Vector3; // of the ball from the middle of the platform
  positioning: number;
  timing: number;
  quality: number;
  isEarly: boolean;
}

/** How a touch with the platform is rated: standing or diving. */
type PassRating = typeof RECEIVE | typeof DIVE;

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
    // A ball dropping in front of the player is met just above the sand at the latest.
    const untilSand = Math.max(secondsToFallTo(ball, ball.radius + ABOVE_SAND) ?? 0, 0);
    const approach = findClosestApproach(
      ball,
      platformPoint(player),
      player.velocity,
      RECEIVE.timing.tooLate,
      Math.min(RECEIVE.timing.tooEarly, untilSand),
    );
    const canReach = reachNeeded(approach.offset, RECEIVE) <= RECEIVE.maxReach;
    // The arms start going to the ball, even if it is a little too far.
    if (approach.offset.length() <= RECEIVE.triesWithin) action.reach.copy(approach.offset);

    const lead = action.elapsed + approach.time;
    const arrivesThisFrame = approach.time <= deltaSeconds;
    if (canReach && arrivesThisFrame && lead >= RECEIVE.timing.tooLate && lead <= RECEIVE.timing.tooEarly) {
      stepBall(ball, Math.max(approach.time, 0)); // bring the ball to the exact moment of contact
      if (ball.landing !== null) return null; // it reached the sand first, so the rally is over
      player.action = { kind: 'recover', remaining: RECEIVE.recoverySeconds.contact };
      return playOffPlatform(player, ball, approach.offset, lead, RECEIVE);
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

/**
 * Sends the ball off the platform as well as `offset` and `lead` deserve: to the setter, or over the net as a free
 * ball if it is the third touch. Also used by the dive.
 */
export function playOffPlatform(
  player: PlayerState,
  ball: BallState,
  offset: THREE.Vector3,
  lead: number,
  rating: PassRating,
): ContactEvent {
  const positioning = ratePositioning(reachNeeded(offset, rating), rating);
  const timing = rateTiming(lead, rating);
  const quality = positioning * timing * rating.bestQuality;
  const touch: PlatformTouch = { offset, positioning, timing, quality, isEarly: isEarly(lead, rating) };

  const from = ball.position;
  const isFreeBall = isThirdTouchNext(player, ball);
  const velocity = isFreeBall ? aimFreeBall(player, ball, touch) : aimPass(player, from, touch);
  const along = Math.hypot(velocity.x, velocity.z) || 1;
  launchBall(ball, velocity, {
    x: (-velocity.z / along) * RECEIVE.backspin,
    y: 0,
    z: (velocity.x / along) * RECEIVE.backspin,
  });

  recordTouch(ball, player, 'receive');
  player.touchLockout = TOUCH_LOCKOUT_SECONDS;
  const event: ContactEvent = {
    kind: 'receive',
    position: from.clone(),
    quality,
    positioning,
    timing,
    lead,
    verdict: isFreeBall ? 'free' : judge(touch),
  };
  player.lastContact = event;
  return event;
}

/**
 * Toward the setter. Each mistake has its own look, so a bad pass tells the player what went wrong:
 * early drops short, late comes off flat, and a poorly positioned ball glances off to the side it was on.
 */
function aimPass(player: PlayerState, from: Point3, touch: PlatformTouch): Point3 {
  const { offset, positioning, timing, quality } = touch;
  const sign = sideSign(player.half);
  const to: Point3 = { x: RECEIVE.target.x, y: RECEIVE.target.height, z: sign * RECEIVE.target.netDistance };
  let apex = lerp(RECEIVE.apexHeight.worst, RECEIVE.apexHeight.best, quality);

  if (touch.isEarly) {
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
  return velocityToArrive(from, to, flightSeconds(from.y, apex, to.y));
}

/** High and deep over the net, a little toward the middle so that it stays in. */
function aimFreeBall(player: PlayerState, ball: BallState, { offset, positioning, quality }: PlatformTouch): Point3 {
  const from = ball.position;
  const { apexHeight, netClearance, towardMiddle, deflection, depthPerNetDistance, minDepth } = FREE_BALL;
  const usualDepth = lerp(FREE_BALL.depth.worst, FREE_BALL.depth.best, quality);
  const depth = Math.min(usualDepth, Math.max(Math.abs(from.z) * depthPerNetDistance, minDepth));
  const to: Point3 = {
    x: from.x * (1 - towardMiddle) + offset.x * deflection * (1 - positioning),
    y: ball.radius,
    z: -sideSign(player.half) * depth,
  };
  const seconds = Math.max(
    flightSeconds(from.y, apexHeight, to.y),
    secondsToClear(from, to, NET_HEIGHT + ball.radius + netClearance, ball.radius + NET_THICKNESS / 2),
  );
  return velocityToArrive(from, to, seconds);
}

/** How far off the ball is. Upward is harder than sideways. */
function reachNeeded({ x, y, z }: THREE.Vector3, { upwardCost }: PassRating): number {
  return Math.hypot(x, y > 0 ? y * upwardCost : y, z);
}

function ratePositioning(distance: number, { perfectRadius, maxReach, qualityAtMaxReach }: PassRating): number {
  const missed = clamp((distance - perfectRadius) / (maxReach - perfectRadius), 0, 1);
  return lerp(1, qualityAtMaxReach, missed);
}

function rateTiming(lead: number, rating: PassRating): number {
  const { tooLate, perfectFrom, perfectTo, tooEarly } = rating.timing;
  const off = isEarly(lead, rating)
    ? (lead - perfectTo) / (tooEarly - perfectTo)
    : Math.max((perfectFrom - lead) / (perfectFrom - tooLate), 0);
  return lerp(1, rating.qualityAtTimingEdge, clamp(off, 0, 1));
}

function isEarly(lead: number, rating: PassRating): boolean {
  return lead > rating.timing.perfectTo;
}

/** Judged by how well it was done, so a dive can be perfect even though its pass never quite is. */
function judge({ positioning, timing, isEarly }: PlatformTouch): ContactVerdict {
  const quality = positioning * timing;
  if (quality >= 0.85) return 'perfect';
  if (quality >= 0.6) return 'good';
  if (positioning < timing) return 'stretched';
  return isEarly ? 'early' : 'late';
}
