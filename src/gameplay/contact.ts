import * as THREE from 'three';
import { BallState, launchBall, Point3 } from '../physics/ballState';
import { CONTACT_LOCKOUT_SECONDS, MIN_CONTACT_QUALITY, ReachSpec } from './actionConfig';
import { ContactAction, PlayerState, forwardOf, sideSign } from './playerState';

/** How a ball sits relative to a player's ideal contact point. */
export interface ContactCheck {
  quality: number;  // 1 = perfect, MIN_CONTACT_QUALITY = right at the edge of reach
  distance: number; // meters (3D, so height counts)
  offsetX: number;  // ball minus contact point, on the ground plane
  offsetZ: number;
}

/** World position of the ideal contact point for an action's reach spec. */
export function getContactPoint(player: PlayerState, reach: ReachSpec, out: THREE.Vector3): THREE.Vector3 {
  const facing = forwardOf(player.yaw);
  const position = player.mesh.position;
  // jumpHeight is how far the feet are off the sand, so jumping raises the contact point too.
  return out.set(
    position.x + facing.x * reach.forward,
    player.jumpHeight + reach.height,
    position.z + facing.z * reach.forward,
  );
}

/**
 * Can this player touch the ball right now at all? A ball is out of play if it is held,
 * has already touched the sand (a dead ball), is on the other side of the net,
 * or this player just touched it.
 */
export function isBallPlayable(player: PlayerState, ball: BallState): boolean {
  if (ball.isHeld) return false;
  if (ball.landing !== null) return false;
  if (player.contactLockout > 0) return false;
  return ball.position.z * sideSign(player.half) >= 0;
}

const contactPoint = new THREE.Vector3();

/**
 * Measures the ball against the ideal contact point. Returns null if the ball is out of play or
 * out of reach. Otherwise gives the contact quality: 1 inside the perfect radius, falling
 * smoothly to MIN_CONTACT_QUALITY at the edge of reach.
 */
export function evaluateContact(player: PlayerState, ball: BallState, reach: ReachSpec): ContactCheck | null {
  if (!isBallPlayable(player, ball)) return null;

  getContactPoint(player, reach, contactPoint);
  const distance = contactPoint.distanceTo(ball.position);
  if (distance > reach.maxReach) return null;

  const quality =
    distance <= reach.perfectRadius
      ? 1
      : THREE.MathUtils.lerp(
          1,
          MIN_CONTACT_QUALITY,
          (distance - reach.perfectRadius) / (reach.maxReach - reach.perfectRadius),
        );

  return {
    quality,
    distance,
    offsetX: ball.position.x - contactPoint.x,
    offsetZ: ball.position.z - contactPoint.z,
  };
}

/** Sends the ball off with a new velocity and spin, and starts the touch lockout. */
export function applyContact(
  player: PlayerState,
  ball: BallState,
  action: ContactAction,
  quality: number,
  distance: number,
  velocity: Point3,
  spin: Point3,
): void {
  launchBall(ball, velocity, spin);
  player.contactLockout = CONTACT_LOCKOUT_SECONDS;
  player.lastContact = { action, quality, distance, ballSpeed: ball.velocity.length() };
}
