import * as THREE from 'three';
import { BLOCK, DIVE, SERVE } from '../gameplay/actionConfig';
import { PlayerState, sideSign } from '../gameplay/playerState';
import { serveDistance } from '../gameplay/serve';
import {
  HALF_LENGTH,
  HALF_WIDTH,
  PLAYER_ACCELERATION,
  PLAYER_DECELERATION,
  PLAYER_MAX_SPEED,
  PLAYER_RADIUS,
  PLAYER_TURN_ACCELERATION,
} from '../world/constants';

// How far the player's center may go: up to the lines, and never through the net.
const MAX_X = HALF_WIDTH - PLAYER_RADIUS;
const MIN_NET_DISTANCE = PLAYER_RADIUS;
const MAX_NET_DISTANCE = HALF_LENGTH - PLAYER_RADIUS;

// Reused every frame to avoid creating garbage objects.
const wantedVelocity = new THREE.Vector3();
const previousVelocity = new THREE.Vector3();

/**
 * Moves a player across the sand according to their commands. Works for either half.
 * A spike, a dive and the jump of a block move the player themselves (spike.ts, dive.ts, block.ts), so then only the limits apply.
 * A server starts behind the baseline and a dive can end outside the lines: from there a player may stay
 * or come in, but not go further out, unless it is to fetch the ball.
 */
export function updatePlayerMovement(player: PlayerState, deltaSeconds: number): void {
  const limits = limitsOf(player);
  if (!movesItself(player)) steer(player, deltaSeconds);
  keepInside(player, limits);
}

export function movesItself({ action }: PlayerState): boolean {
  if (action.kind === 'serve') return action.jump !== null;
  return action.kind === 'spike' || action.kind === 'dive' || (action.kind === 'block' && action.phase === 'jump');
}

/** How far a player may go. `nearest` and `farthest` are measured from the net. */
export interface CourtLimits {
  side: number;
  nearest: number;
  farthest: number;
}

export function limitsOf(player: PlayerState): CourtLimits {
  const { action, position, walkBack } = player;
  const netDistance = position.z * sideSign(player.half);
  const margin = action.kind === 'dive' ? DIVE.outsideCourt : 0;
  return {
    side: Math.max(MAX_X + margin, Math.abs(position.x), walkBack ? Math.abs(walkBack.to.x) : 0),
    nearest: action.kind === 'dive' ? THREE.MathUtils.clamp(netDistance, MIN_NET_DISTANCE, DIVE.netDistance) : MIN_NET_DISTANCE,
    farthest: Math.max(
      MAX_NET_DISTANCE + margin,
      netDistance,
      walkBack ? Math.abs(walkBack.to.z) : 0,
      action.kind === 'serve' ? serveDistance(action.type) : 0,
    ),
  };
}

function steer(player: PlayerState, deltaSeconds: number): void {
  const { action, commands, position, velocity } = player;

  // 1. The velocity we want. Limited to length 1 so diagonals are not faster.
  // A server only moves along the baseline, and stands still once the ball goes up.
  if (action.kind !== 'serve') wantedVelocity.set(commands.moveX, 0, commands.moveZ).clampLength(0, 1);
  else wantedVelocity.set(action.phase === 'hold' ? commands.moveX : 0, 0, 0).clampLength(0, 1);
  // A blocker loading for the jump shuffles along the net and is drawn in to the right distance from it.
  if (action.kind === 'block') wantedVelocity.set(commands.moveX, 0, 0).clampLength(0, 1);
  wantedVelocity.multiplyScalar(PLAYER_MAX_SPEED * player.movementScale);
  if (action.kind === 'block') {
    const toSpot = sideSign(player.half) * BLOCK.netDistance - position.z;
    wantedVelocity.z = THREE.MathUtils.clamp(toSpot * BLOCK.pullRate, -BLOCK.maxPullSpeed, BLOCK.maxPullSpeed);
  }
  // A server who chose another serve walks to where that one starts.
  if (action.kind === 'serve' && action.phase === 'hold') {
    const toSpot = sideSign(player.half) * serveDistance(action.type) - position.z;
    const { rate, maxSpeed } = SERVE.stepBack;
    wantedVelocity.z = Math.abs(toSpot) < 0.01 ? 0 : THREE.MathUtils.clamp(toSpot * rate, -maxSpeed, maxSpeed);
  }
  const hasInput = wantedVelocity.lengthSq() > 0;

  // 2. Move the current velocity toward it at a limited rate, which is what gives the player weight.
  previousVelocity.copy(velocity);
  const rate = hasInput ? accelerationToward(velocity, wantedVelocity) : PLAYER_DECELERATION;
  moveToward(velocity, wantedVelocity, rate * deltaSeconds);

  // 3. Move. The average of the old and new velocity keeps distances the same at any frame rate.
  position.addScaledVector(previousVelocity.add(velocity), 0.5 * deltaSeconds);
}

/**
 * Speeding up uses the normal rate. Changing direction digs the feet in and pushes harder, the more
 * so the sharper the turn, so a full reversal feels quick without being instant.
 */
function accelerationToward(velocity: THREE.Vector3, wanted: THREE.Vector3): number {
  const lengths = velocity.length() * wanted.length();
  if (lengths < 1e-6) return PLAYER_ACCELERATION; // starting from a standstill
  const sharpness = (1 - velocity.dot(wanted) / lengths) / 2; // 0 = straight on, 1 = full reversal
  return THREE.MathUtils.lerp(PLAYER_ACCELERATION, PLAYER_TURN_ACCELERATION, sharpness);
}

/** Moves `current` in a straight line toward `target` by at most `maxChange`, never overshooting. */
function moveToward(current: THREE.Vector3, target: THREE.Vector3, maxChange: number): void {
  const distance = current.distanceTo(target);
  if (distance <= maxChange) current.copy(target);
  else current.lerp(target, maxChange / distance);
}

/** Stops the player at the lines and the net, and cancels the speed going into them. */
export function keepInside(player: PlayerState, limits: CourtLimits): void {
  const { position, velocity } = player;
  const sign = sideSign(player.half);

  if (Math.abs(position.x) > limits.side) {
    const edge = Math.sign(position.x);
    position.x = edge * limits.side;
    if (velocity.x * edge > 0) velocity.x = 0;
  }

  const netDistance = position.z * sign;
  const allowed = THREE.MathUtils.clamp(netDistance, limits.nearest, limits.farthest);
  if (netDistance !== allowed) {
    position.z = allowed * sign;
    const isMovingOut = velocity.z * sign * (netDistance - allowed) > 0;
    if (isMovingOut) velocity.z = 0;
  }
}
