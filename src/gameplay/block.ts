import * as THREE from 'three';
import { stepBall } from '../physics/ballPhysics';
import { BallState, Point3, launchBall } from '../physics/ballState';
import { GRAVITY, NET_HEIGHT } from '../world/constants';
import { BLOCK, MAX_TOUCHES, TOUCH_LOCKOUT_SECONDS } from './actionConfig';
import { flightSeconds, velocityToArrive } from './launchSolver';
import { BlockAction, ContactEvent, ContactVerdict, PlayerState, recordTouch, sideSign } from './playerState';

const { lerp, clamp, smoothstep } = THREE.MathUtils;

/** The other team is building an attack or has just hit it, so this player's team may block. */
export function isBlockTime(player: PlayerState, ball: BallState): boolean {
  const touch = ball.lastTouch;
  if (touch === null || ball.landing !== null || touch.half === player.half) return false;
  if (touch.kind === 'spike') return true;
  return (touch.kind === 'receive' || touch.kind === 'set') && touch.number < MAX_TOUCHES; // a free ball is not an attack
}

/** Starts loading the legs if the player pressed for it near the net. The jump comes when the key is let go. */
export function tryStartBlock(player: PlayerState, ball: BallState): boolean {
  const netDistance = player.position.z * sideSign(player.half);
  if (!isBlockTime(player, ball) || netDistance > BLOCK.maxStartDistance) return false;
  const age = player.commands.take('block');
  if (age === null) return false;
  player.action = { kind: 'block', phase: 'load', held: age, airTime: 0, jumpSpeed: 0, takeoffZ: 0, passed: null };
  return true;
}

/** Loads, jumps and lands. Returns the contact at the moment the spike meets the hands. */
export function updateBlock(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const { action, position, velocity } = player;
  if (action.kind !== 'block') return null;

  if (action.phase === 'load') {
    if (player.commands.isHoldingBlock) {
      action.held += deltaSeconds;
      return null;
    }
    action.phase = 'jump';
    action.jumpSpeed = Math.sqrt(2 * GRAVITY * BLOCK.jumpHeight * loadPower(action.held));
    action.takeoffZ = position.z;
    velocity.set(velocity.x * BLOCK.driftKept, 0, 0);
  }

  const contact = meetSpike(player, action, ball, deltaSeconds);

  action.airTime += deltaSeconds;
  position.addScaledVector(velocity, deltaSeconds);
  position.y = jumpHeightAt(action, action.airTime);
  // Whoever jumped too far back still drifts up to the net on the way up.
  const risen = smoothstep(action.airTime, 0, airSeconds(action) / 2);
  position.z = lerp(action.takeoffZ, sideSign(player.half) * BLOCK.netDistance, risen);
  if (action.airTime >= airSeconds(action)) {
    position.y = 0;
    player.action = { kind: 'recover', remaining: BLOCK.recoverySeconds };
  }
  return contact;
}

/** How much of the full jump this hold gives: weak when rushed, best in the middle, weaker again when held too long. */
export function loadPower(held: number): number {
  const { perfectFrom, perfectTo, tooLong } = BLOCK.hold;
  if (held < perfectFrom) return lerp(BLOCK.powerAtTap, 1, smoothstep(held, 0, perfectFrom));
  return lerp(1, BLOCK.powerAtTooLong, smoothstep(held, perfectTo, tooLong));
}

/** Seconds from takeoff to landing. A weak jump is also a short one. */
export function airSeconds(action: BlockAction): number {
  return (2 * action.jumpSpeed) / GRAVITY;
}

function jumpHeightAt(action: BlockAction, airTime: number): number {
  return Math.max(action.jumpSpeed * airTime - 0.5 * GRAVITY * airTime * airTime, 0);
}

/** Checks the hands at the exact moment a spike passes them, between frames if need be. */
function meetSpike(
  player: PlayerState,
  action: BlockAction,
  ball: BallState,
  deltaSeconds: number,
): ContactEvent | null {
  const sign = sideSign(player.half);
  const touch = ball.lastTouch;
  if (action.passed !== null || touch?.kind !== 'spike' || touch.half === player.half) return null;
  if (ball.landing !== null || ball.velocity.z * sign <= 0) return null;

  const time = (-sign * BLOCK.reachOver - ball.position.z) / ball.velocity.z;
  if (time < 0 || time > deltaSeconds) return null;
  const ballHeight = ball.position.y + ball.velocity.y * time - 0.5 * GRAVITY * time * time;
  if (ballHeight < NET_HEIGHT) return null; // the net takes this one

  const fingertips = jumpHeightAt(action, action.airTime + time) + BLOCK.reachHeight;
  const cover = fingertips + ball.radius - ballHeight;
  const offset = ball.position.x + ball.velocity.x * time - (player.position.x + player.velocity.x * time);
  action.passed = { cover, offset };
  if (cover <= 0 || Math.abs(offset) > BLOCK.maxReach) return null;

  stepBall(ball, time); // bring the ball to the exact moment of contact
  return hit(player, ball, cover, offset);
}

/** Each mistake has its own look: off to the side glances off the hands, too low only slows the ball down. */
function hit(player: PlayerState, ball: BallState, cover: number, offset: number): ContactEvent {
  const centering = 1 - clamp((Math.abs(offset) - BLOCK.perfectRadius) / (BLOCK.maxReach - BLOCK.perfectRadius), 0, 1);
  const coverage = clamp(cover / BLOCK.fullCover, 0, 1);
  const quality = centering * coverage;
  const sign = sideSign(player.half);
  const from = ball.position.clone();

  let verdict: ContactVerdict;
  let to: Point3;
  let seconds: number;
  if (centering < BLOCK.wipe.belowCentering) {
    const { sideways, depth, apexRise } = BLOCK.wipe;
    verdict = 'wipe';
    to = { x: from.x + Math.sign(offset) * lerp(sideways.worst, sideways.best, centering), y: ball.radius, z: sign * depth };
    seconds = flightSeconds(from.y, from.y + apexRise, to.y);
  } else if (coverage < BLOCK.soft.belowCoverage) {
    const { depth, apexRise } = BLOCK.soft;
    verdict = 'soft';
    to = { x: from.x + offset, y: ball.radius, z: sign * lerp(depth.worst, depth.best, coverage) };
    seconds = flightSeconds(from.y, from.y + apexRise, to.y);
  } else {
    const { depth, seconds: flight } = BLOCK.stuff;
    verdict = 'stuff';
    to = { x: from.x + offset, y: ball.radius, z: -sign * lerp(depth.worst, depth.best, quality) };
    seconds = lerp(flight.worst, flight.best, quality);
  }
  launchBall(ball, velocityToArrive(from, to, seconds), { x: sign * BLOCK.spin, y: 0, z: 0 });

  recordTouch(ball, player, 'block');
  player.touchLockout = TOUCH_LOCKOUT_SECONDS;
  const event: ContactEvent = {
    kind: 'block',
    position: from,
    quality,
    positioning: centering,
    timing: coverage,
    lead: 0,
    verdict,
  };
  player.lastContact = event;
  return event;
}
