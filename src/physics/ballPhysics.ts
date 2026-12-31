import * as THREE from 'three';
import {
  BOUNCE_CUTOFF_SPEED,
  MAX_STEP_DISTANCE_FACTOR,
  MAX_SUBSTEPS_PER_FRAME,
  MAX_SUBSTEP_SECONDS,
  NET_HALF_WIDTH,
  NET_HEIGHT,
  NET_RESTITUTION,
  NET_SPIN_RETENTION,
  NET_TANGENT_RETENTION,
  SAND_IMPACT_MIN_SPEED,
  SAND_IMPACT_TANGENT_RETENTION,
  SAND_RESTITUTION,
  SAND_ROLL_DECELERATION,
  SAND_SPIN_RETENTION,
  SETTLE_SPEED,
} from '../world/constants';
import { BallFloat, BallState, isFootprintOverCourt, pullOn } from './ballState';

// Reused every step to avoid creating garbage objects.
const acceleration = new THREE.Vector3();
const contactNormal = new THREE.Vector3();
const tangentVelocity = new THREE.Vector3();

/**
 * Advances the ball by `deltaSeconds`. Safe to call every frame with any delta.
 * Settled and guided balls do nothing until something launches or resets them.
 */
export function stepBall(state: BallState, deltaSeconds: number): void {
  if (deltaSeconds <= 0 || isSettled(state) || state.phase === 'guided') return;

  // Split the frame into equal substeps (see chooseSubstepCount) and run the physics on each.
  const stepCount = chooseSubstepCount(state, deltaSeconds);
  const stepSeconds = deltaSeconds / stepCount;

  for (let i = 0; i < stepCount; i++) {
    substep(state, stepSeconds);
    if (isSettled(state)) break; // nothing left to simulate this frame
  }
}

// A function (instead of a direct comparison) because substep() can change the phase, and
// TypeScript would otherwise assume the phase is unchanged after the first check.
function isSettled(state: BallState): boolean {
  return state.phase === 'settled';
}

/**
 * Two rules decide how finely to slice a frame:
 *  1. No slice longer than MAX_SUBSTEP_SECONDS (keeps results the same at any frame rate).
 *  2. The ball moves no more than half its radius per slice, so it can never jump over a thin
 *     surface like the net between two checks.
 */
function chooseSubstepCount(state: BallState, deltaSeconds: number): number {
  const maxStepDistance = state.radius * MAX_STEP_DISTANCE_FACTOR;
  const countByTime = Math.ceil(deltaSeconds / MAX_SUBSTEP_SECONDS);
  const countByDistance = Math.ceil((state.velocity.length() * deltaSeconds) / maxStepDistance);
  return Math.min(Math.max(countByTime, countByDistance, 1), MAX_SUBSTEPS_PER_FRAME);
}

function substep(state: BallState, dt: number): void {
  const zBeforeMove = state.position.z; // which side of the net we started on (used by the net check)

  computeAcceleration(state, acceleration);

  // Constant-acceleration motion, exact for gravity:
  //   position += velocity * dt + 0.5 * acceleration * dt^2
  //   velocity += acceleration * dt
  // (the position uses the OLD velocity, so it is updated first)
  state.position.addScaledVector(state.velocity, dt).addScaledVector(acceleration, 0.5 * dt * dt);
  state.velocity.addScaledVector(acceleration, dt);

  if (state.float) state.float.elapsed += dt;

  collideWithNet(state, zBeforeMove);
  collideWithSand(state, dt);
  if (state.isTouchingNet || state.landing !== null) {
    state.float = null;
    state.dip = 0;
  }

  state.isOverCourt = isFootprintOverCourt(state.position.x, state.position.z, state.radius);
}

/** Total acceleration on the ball: gravity, the dip of a topspin serve, and the sideways push of a floating one. */
function computeAcceleration(state: BallState, out: THREE.Vector3): THREE.Vector3 {
  out.set(0, -pullOn(state), 0);
  const { float } = state;
  if (float && float.elapsed >= float.start) {
    out.x = float.strength * Math.sin(float.rate * (float.elapsed - float.start) + float.phase);
  }
  return out;
}

/** How far a float has moved the ball sideways, `seconds` after the launch. */
export function floatDrift({ start, strength, rate, phase }: BallFloat, seconds: number): number {
  const t = Math.max(seconds - start, 0);
  return (strength / rate) * (t * Math.cos(phase) - (Math.sin(rate * t + phase) - Math.sin(phase)) / rate);
}

/**
 * Speed the ball rebounds with after hitting a surface at `impactSpeed`.
 * A rebound below BOUNCE_CUTOFF_SPEED becomes 0, which is what stops endless tiny bouncing.
 */
function reboundSpeed(impactSpeed: number, restitution: number): number {
  const rebound = impactSpeed * restitution;
  return rebound >= BOUNCE_CUTOFF_SPEED ? rebound : 0;
}

/**
 * Ball vs the net, modeled as a flat rectangle in the plane Z = 0 (zero thickness):
 * X from -NET_HALF_WIDTH to +NET_HALF_WIDTH, Y from 0 (sand) to NET_HEIGHT.
 *
 * Find the point on that rectangle closest to the ball's center. If it is closer than the radius,
 * the ball is touching. The direction from that point to the center is the contact normal:
 *  - near the middle of the net it points along Z, so the net acts like a soft wall;
 *  - near the top edge it points mostly up, so the ball gets nudged up and over (a graze).
 */
function collideWithNet(state: BallState, zBeforeMove: number): void {
  const { velocity, angularVelocity } = state;

  if (!resolveNetOverlap(state, zBeforeMove)) {
    state.isTouchingNet = false;
    return;
  }

  const isNewContact = !state.isTouchingNet;
  if (isNewContact) {
    state.isTouchingNet = true;
    state.netContactCount += 1;
  }

  // Only react if the ball is moving INTO the net.
  const normalSpeed = velocity.dot(contactNormal); // negative = moving into the net
  if (normalSpeed >= 0) return;

  const impactSpeed = -normalSpeed;
  const rebound = reboundSpeed(impactSpeed, NET_RESTITUTION);

  // Split the velocity into "into the net" and "along the net" parts.
  // Remove the into-part, add a small rebound, and (on first touch) slow the along-part.
  tangentVelocity.copy(velocity).addScaledVector(contactNormal, impactSpeed);
  if (isNewContact) {
    tangentVelocity.multiplyScalar(NET_TANGENT_RETENTION);
    angularVelocity.multiplyScalar(NET_SPIN_RETENTION);
  }
  velocity.copy(tangentVelocity).addScaledVector(contactNormal, rebound);
}

/**
 * If the ball overlaps the net, pushes it out onto the surface, stores the contact normal in
 * `contactNormal`, and returns true. Returns false if there is no contact.
 */
function resolveNetOverlap(state: BallState, zBeforeMove: number): boolean {
  const { position, velocity, radius } = state;

  // Safety net: if the ball's center went THROUGH the net sheet within this one substep (only
  // possible at extreme speeds, or if it was launched from inside the net), put it back on the
  // side it came from instead of letting it slip through.
  const crossedSheet =
    (zBeforeMove > 0 && position.z <= 0) || (zBeforeMove < 0 && position.z >= 0);
  const withinNetFace =
    Math.abs(position.x) <= NET_HALF_WIDTH && position.y >= 0 && position.y <= NET_HEIGHT;
  if (crossedSheet && withinNetFace) {
    const sideItCameFrom = zBeforeMove > 0 ? 1 : -1;
    contactNormal.set(0, 0, sideItCameFrom);
    position.z = sideItCameFrom * radius;
    return true;
  }

  // Quick exit: if the ball is farther than one radius from the plane Z = 0, it cannot touch.
  if (Math.abs(position.z) >= radius) return false;

  const nearestX = THREE.MathUtils.clamp(position.x, -NET_HALF_WIDTH, NET_HALF_WIDTH);
  const nearestY = THREE.MathUtils.clamp(position.y, 0, NET_HEIGHT);
  const offsetX = position.x - nearestX;
  const offsetY = position.y - nearestY;
  const offsetZ = position.z; // the nearest point's Z is always 0

  const distanceSquared = offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ;
  if (distanceSquared >= radius * radius) return false;

  const distance = Math.sqrt(distanceSquared);
  if (distance > 1e-6) {
    contactNormal.set(offsetX, offsetY, offsetZ).divideScalar(distance);
  } else {
    // Center exactly on the net sheet: push back toward where it came from.
    contactNormal.set(0, 0, velocity.z > 0 ? -1 : 1);
  }

  // Push the ball out so it rests on the surface instead of inside it.
  position.set(nearestX, nearestY, 0).addScaledVector(contactNormal, radius);
  return true;
}

/** Ball vs the sand: the ground plane Y = 0, so the ball's center cannot go below Y = radius. */
function collideWithSand(state: BallState, dt: number): void {
  const { position, velocity, angularVelocity, radius } = state;

  if (position.y > radius) {
    // In the air. If we were sliding, the ball has lifted off.
    if (state.phase === 'grounded') state.phase = 'inFlight';
    return;
  }

  position.y = radius;

  if (velocity.y < 0) {
    const impactSpeed = -velocity.y;
    velocity.y = reboundSpeed(impactSpeed, SAND_RESTITUTION);

    if (state.landing === null) recordLanding(state);

    // A real impact grips the sand: lose horizontal speed and spin. Tiny speeds are just
    // the ball resting (gravity pushes it down a little every substep), so they are skipped.
    if (impactSpeed > SAND_IMPACT_MIN_SPEED) {
      velocity.x *= SAND_IMPACT_TANGENT_RETENTION;
      velocity.z *= SAND_IMPACT_TANGENT_RETENTION;
      angularVelocity.multiplyScalar(SAND_SPIN_RETENTION);
    }
  }

  if (velocity.y > 0) {
    state.phase = 'inFlight'; // a real bounce
    return;
  }

  state.phase = 'grounded';
  slideOnSand(state, dt);
}

/** Sand friction: slows horizontal motion (and spin with it) and settles the ball when nearly stopped. */
function slideOnSand(state: BallState, dt: number): void {
  const { velocity, angularVelocity } = state;
  const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
  const newSpeed = Math.max(0, horizontalSpeed - SAND_ROLL_DECELERATION * dt);

  if (newSpeed < SETTLE_SPEED) {
    velocity.set(0, 0, 0);
    angularVelocity.set(0, 0, 0);
    state.phase = 'settled';
    return;
  }

  const scale = newSpeed / horizontalSpeed;
  velocity.x *= scale;
  velocity.z *= scale;
  angularVelocity.multiplyScalar(scale);
}

/** Records where the ball first touched the sand, and whether that spot is in bounds. */
function recordLanding(state: BallState): void {
  const { position, radius } = state;
  state.landing = {
    position: position.clone(),
    inBounds: isFootprintOverCourt(position.x, position.z, radius),
    half: position.z >= 0 ? 'human' : 'ai',
  };
}
