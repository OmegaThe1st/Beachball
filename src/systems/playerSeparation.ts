import * as THREE from 'three';
import { PlayerState } from '../gameplay/playerState';
import {
  PLAYER_SEPARATION,
  PLAYER_SEPARATION_MAX_SPEED,
  PLAYER_SEPARATION_RATE,
  PLAYER_SEPARATION_SIDESTEP,
} from '../world/constants';
import { keepInside, limitsOf, movesItself } from './playerMovement';

// Reused every frame.
const apart = new THREE.Vector3();
const closing = new THREE.Vector3();
const push = new THREE.Vector3();

/**
 * Pushes two teammates apart when they stand in each other. It is soft: they can brush past each other and
 * nobody is ever stopped on the way to the ball, but they cannot stay in the same place.
 * A player whose action needs an exact path or spot stays on it, so the other one gives way.
 */
export function separateTeammates(a: PlayerState, b: PlayerState, deltaSeconds: number): void {
  const canPushA = !isFixed(a);
  const canPushB = !isFixed(b);
  if (!canPushA && !canPushB) return;

  apart.subVectors(a.position, b.position).setY(0);
  const distance = apart.length();
  const overlap = PLAYER_SEPARATION - distance;
  if (overlap <= 0) return;
  if (distance > 1e-4) apart.divideScalar(distance);
  else apart.set(1, 0, 0); // exactly in the same place: any direction will do

  // Sideways too, toward the side they are already passing each other on.
  closing.subVectors(a.velocity, b.velocity);
  const side = apart.x * closing.z - apart.z * closing.x >= 0 ? 1 : -1;
  push.set(apart.x - apart.z * side * PLAYER_SEPARATION_SIDESTEP, 0, apart.z + apart.x * side * PLAYER_SEPARATION_SIDESTEP);

  const share = canPushA && canPushB ? 0.5 : 1;
  const undone = share * overlap * (1 - Math.exp(-PLAYER_SEPARATION_RATE * deltaSeconds));
  push.multiplyScalar(Math.min(undone, PLAYER_SEPARATION_MAX_SPEED * deltaSeconds));
  if (canPushA) shift(a, push);
  if (canPushB) shift(b, push.negate());
}

function shift(player: PlayerState, by: THREE.Vector3): void {
  const limits = limitsOf(player); // from before the push, so it cannot move a player out of the court
  player.position.add(by);
  keepInside(player, limits);
}

function isFixed(player: PlayerState): boolean {
  const { action, walkBack } = player;
  if (walkBack?.isNeeded) return true; // two of these may need the same place: the ball can lie where the server stands
  return movesItself(player) || action.kind === 'serve' || (action.kind === 'set' && action.phase === 'contact');
}
