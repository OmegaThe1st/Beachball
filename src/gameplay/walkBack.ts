import * as THREE from 'three';
import { PLAYER_MAX_SPEED } from '../world/constants';
import { CPU, WALK_BACK } from './actionConfig';
import { PlayerState, WalkBack } from './playerState';

/** Ends the celebration and sends a player somewhere before the next serve. */
export function startWalkBack(player: PlayerState, x: number, z: number, options: Partial<Omit<WalkBack, 'to'>> = {}): void {
  player.celebration = null;
  player.walkBack = {
    to: new THREE.Vector3(x, 0, z),
    speed: WALK_BACK.speed,
    face: null,
    isNeeded: false,
    isDone: false,
    ...options,
  };
}

/**
 * Writes the movement of the way back. With `isInterrupted` a person is steering, which ends it for
 * everyone the next rally does not have to wait for.
 */
export function steerWalkBack({ walkBack, commands, position }: PlayerState, isInterrupted: boolean): void {
  if (walkBack === null) return;
  if (isInterrupted && !walkBack.isNeeded) {
    walkBack.isDone = true;
    return;
  }
  commands.moveX = 0;
  commands.moveZ = 0;
  const x = walkBack.to.x - position.x;
  const z = walkBack.to.z - position.z;
  const distance = Math.hypot(x, z);
  // Someone who is needed and gets pushed away goes back. Anyone else is done for good.
  walkBack.isDone = distance < CPU.closeEnough || (walkBack.isDone && !walkBack.isNeeded);
  if (walkBack.isDone) return;
  const speed = Math.min((distance * CPU.arriveRate) / PLAYER_MAX_SPEED, walkBack.speed);
  commands.moveX = (x / distance) * speed;
  commands.moveZ = (z / distance) * speed;
}

/** About how long the walk takes: at a steady speed, then slowing down at CPU.arriveRate until close enough. */
export function walkSeconds(distance: number): number {
  const speed = WALK_BACK.speed * PLAYER_MAX_SPEED;
  const braking = Math.min(speed / CPU.arriveRate, distance);
  return (distance - braking) / speed + Math.log(Math.max(braking / CPU.closeEnough, 1)) / CPU.arriveRate;
}
