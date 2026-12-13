import * as THREE from 'three';
import { stepBall } from '../physics/ballPhysics';
import { BallState } from '../physics/ballState';
import { DIVE } from './actionConfig';
import { findClosestApproach, secondsToFallTo } from './ballPrediction';
import { ContactEvent, DiveAction, PlayerState, canTouch, forwardOf, sideSign } from './playerState';
import { playOffPlatform } from './receive';

const { lerp, smoothstep } = THREE.MathUtils;

const PLATFORM_SPEED_SAMPLE_SECONDS = 0.001;
const ABOVE_SAND = 0.02; // meters. A ball lower than this counts as down, so a late arm cannot save it

/**
 * Starts a dive if one was pressed. The run carries on into it and the legs add a push toward the held
 * direction, so momentum decides how far it can go. Standing still with no direction held, it goes straight ahead.
 */
export function tryStartDive(player: PlayerState, ball: BallState): boolean {
  if (player.commands.take('dive') === null) return false;
  const { commands, velocity } = player;
  const push = new THREE.Vector3(commands.moveX, 0, commands.moveZ);
  if (push.lengthSq() === 0) push.copy(velocity);
  if (push.lengthSq() < 0.01) {
    const ahead = forwardOf(player.yaw);
    push.set(ahead.x, 0, ahead.z);
  }
  push.normalize();
  velocity.addScaledVector(push, DIVE.push);
  aimAtBall(player, ball);

  // A push straight against the run can cancel it out, which leaves only the push to say where to go.
  const direction = velocity.length() > 0.1 ? velocity.clone().normalize() : push;
  player.action = { kind: 'dive', elapsed: 0, direction: { x: direction.x, z: direction.z }, reach: new THREE.Vector3() };
  return true;
}

/** Turns and shortens a dive that goes roughly toward the ball, so the platform gets there with it. Never lengthens it. */
function aimAtBall({ position, velocity, half }: PlayerState, ball: BallState): void {
  if (ball.landing !== null || ball.phase === 'guided') return;
  const { timing, platform, aim } = DIVE;
  const untilLow = secondsToFallTo(ball, platform.full.height) ?? 0;
  const time = THREE.MathUtils.clamp(untilLow, timing.perfectFrom, timing.tooEarly);
  const way = ball.position.clone().addScaledVector(ball.velocity, time);
  if (way.z * sideSign(half) <= 0) return; // still on the other side by then
  way.sub(position).setY(0);
  if (way.angleTo(velocity) > aim.maxTurn) return; // the player wants to go somewhere else

  const needed = (way.length() - divePlatformAt(time).forward) / time;
  const speed = velocity.length();
  velocity.copy(way).setLength(Math.min(Math.max(needed, aim.minSpeed), speed));
}

/** Runs one frame of a dive: the flight, where the ball can be played, then the slide and getting up. */
export function updateDive(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const { action } = player;
  if (action.kind !== 'dive') return null;

  const contact = tryPass(player, action, ball, deltaSeconds);
  move(player, action, deltaSeconds);
  action.elapsed += deltaSeconds;
  if (action.elapsed >= DIVE.seconds) player.action = { kind: 'free' };
  return contact;
}

/** Where the platform is during a dive: the ball's center, from the point on the sand under the hips. */
export function divePlatformAt(elapsed: number): { forward: number; height: number } {
  const { start, full, stretchSeconds } = DIVE.platform;
  const stretch = smoothstep(elapsed, 0, stretchSeconds);
  return { forward: lerp(start.forward, full.forward, stretch), height: lerp(start.height, full.height, stretch) };
}

/** True on the one frame the chest comes down, for effects. Call after the actions of that frame. */
export function isLandingDive({ action }: PlayerState, deltaSeconds: number): boolean {
  if (action.kind !== 'dive') return false;
  return action.elapsed >= DIVE.flightSeconds && action.elapsed - deltaSeconds < DIVE.flightSeconds;
}

function tryPass(player: PlayerState, action: DiveAction, ball: BallState, deltaSeconds: number): ContactEvent | null {
  const untilSand = secondsToFallTo(ball, ball.radius + ABOVE_SAND) ?? 0;
  const timeLeft = Math.min(DIVE.timing.tooEarly - action.elapsed, untilSand);
  if (timeLeft <= 0 || !canTouch(player, ball)) return null;

  const platform = platformPoint(player, action, action.elapsed);
  const platformVelocity = platformPoint(player, action, action.elapsed + PLATFORM_SPEED_SAMPLE_SECONDS)
    .sub(platform)
    .divideScalar(PLATFORM_SPEED_SAMPLE_SECONDS)
    .add(player.velocity);
  const approach = findClosestApproach(ball, platform, platformVelocity, 0, timeLeft);
  if (approach.offset.length() > DIVE.maxReach) return null;

  action.reach.copy(approach.offset); // the arms start going to the ball
  if (approach.time > deltaSeconds) return null;
  stepBall(ball, approach.time); // bring the ball to the exact moment of contact
  return playOffPlatform(player, ball, approach.offset, action.elapsed + approach.time, DIVE);
}

function platformPoint({ position }: PlayerState, { direction }: DiveAction, elapsed: number): THREE.Vector3 {
  const { forward, height } = divePlatformAt(elapsed);
  return new THREE.Vector3(position.x + direction.x * forward, height, position.z + direction.z * forward);
}

/** Steady speed in the air, then the sand takes most of it at once and stops the rest. */
function move({ position, velocity }: PlayerState, { elapsed }: DiveAction, deltaSeconds: number): void {
  const inAir = THREE.MathUtils.clamp(DIVE.flightSeconds - elapsed, 0, deltaSeconds);
  position.addScaledVector(velocity, inAir);
  const onSand = deltaSeconds - inAir;
  if (onSand <= 0) return;

  if (elapsed <= DIVE.flightSeconds) velocity.multiplyScalar(DIVE.landingSpeed);
  const speed = velocity.length();
  if (speed === 0) return;
  const slideSeconds = Math.min(onSand, speed / DIVE.slideDeceleration);
  position.addScaledVector(velocity, slideSeconds * (1 - (DIVE.slideDeceleration * slideSeconds) / (2 * speed)));
  velocity.multiplyScalar(Math.max(1 - (DIVE.slideDeceleration * slideSeconds) / speed, 0));
}
