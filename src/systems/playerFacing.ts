import * as THREE from 'three';
import { DIVE, WALK_BACK } from '../gameplay/actionConfig';
import { celebrationYaw } from '../gameplay/celebration';
import { PlayerState, forwardOf, wrapAngle, yawToNet, yawToward } from '../gameplay/playerState';
import { BallState } from '../physics/ballState';
import {
  PLAYER_FACING_HOLD_DISTANCE,
  PLAYER_FACING_RESPONSE,
  PLAYER_MAX_SPEED,
  PLAYER_RUN_TURN_DEG,
} from '../world/constants';

/**
 * Turns a player smoothly toward a live ball, or toward the net once the ball is dead
 * or while spiking, blocking or serving. A celebration has its own direction, and so has the walk back. A dive turns the body into its own direction.
 * Running sideways also opens the body part of the way into the run. Running straight at or away
 * from the ball does not, so players backpedal with their eyes on the ball.
 */
export function updatePlayerFacing(player: PlayerState, ball: BallState, deltaSeconds: number): void {
  const lookYaw = yawToLookAt(player, ball);
  const look = forwardOf(lookYaw);

  // How much of the run goes to the player's left of where they look: -1 = full speed right, +1 = left.
  const leftwardSpeed = player.velocity.x * look.z - player.velocity.z * look.x;
  const wantedYaw = lookYaw + (leftwardSpeed / PLAYER_MAX_SPEED) * THREE.MathUtils.degToRad(PLAYER_RUN_TURN_DEG);

  // Close a fixed share of the remaining angle per second: quick at first, then easing in.
  const rate = player.action.kind === 'dive' ? DIVE.turnRate : PLAYER_FACING_RESPONSE;
  const share = 1 - Math.exp(-rate * deltaSeconds);
  player.yaw = wrapAngle(player.yaw + wrapAngle(wantedYaw - player.yaw) * share);
}

function yawToLookAt(player: PlayerState, ball: BallState): number {
  const { action } = player;
  const { kind } = action;
  if (action.kind === 'dive') return yawToward(action.direction.x, action.direction.z);
  if (player.celebration && kind === 'free') return celebrationYaw(player, player.celebration);
  if (player.walkBack && kind === 'free') {
    const { to, face } = player.walkBack;
    if (face) return yawToward(face.x - player.position.x, face.z - player.position.z);
    const dx = to.x - player.position.x;
    const dz = to.z - player.position.z;
    if (Math.hypot(dx, dz) > WALK_BACK.netYawDistance) return yawToward(dx, dz);
  }
  if (kind === 'spike' || kind === 'block' || kind === 'serve' || ball.landing !== null) return yawToNet(player.half);
  const dx = ball.position.x - player.position.x;
  const dz = ball.position.z - player.position.z;
  // With the ball right overhead its direction flips around wildly, so square up to the net instead.
  if (Math.hypot(dx, dz) < PLAYER_FACING_HOLD_DISTANCE) return yawToNet(player.half);
  return yawToward(dx, dz);
}
