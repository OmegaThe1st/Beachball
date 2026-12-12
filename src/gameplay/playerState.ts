import * as THREE from 'three';
import { CourtHalf } from '../physics/ballState';
import { PlayerCommands } from './commands';

export type PlayerRole = 'setter' | 'spiker';
export type Handedness = 'right' | 'left';

/**
 * Everything the game knows about one player. Pure data: the visual (entities/player.ts) only reads
 * it, so leaning and animation can never change where the player really is.
 */
export interface PlayerState {
  position: THREE.Vector3; // the point on the sand between the feet
  velocity: THREE.Vector3; // meters per second
  yaw: number;             // facing, in radians. See forwardOf
  half: CourtHalf;
  role: PlayerRole;
  handedness: Handedness;  // the hitting arm
  commands: PlayerCommands;
}

export function createPlayerState(half: CourtHalf, role: PlayerRole, x: number, z: number): PlayerState {
  return {
    position: new THREE.Vector3(x, 0, z),
    velocity: new THREE.Vector3(),
    yaw: yawToNet(half),
    half,
    role,
    handedness: 'right',
    commands: new PlayerCommands(),
  };
}

/** Changes role. Waiting presses are dropped, because the same key means something else in the new role. */
export function setRole(player: PlayerState, role: PlayerRole): void {
  player.role = role;
  player.commands.clearQueue();
}

/** +1 for the human's half (+Z), -1 for the AI's half (-Z). */
export function sideSign(half: CourtHalf): 1 | -1 {
  return half === 'human' ? 1 : -1;
}

/** The yaw that faces straight at the net. */
export function yawToNet(half: CourtHalf): number {
  return half === 'human' ? 0 : Math.PI;
}

/**
 * Unit vector the player faces, on the ground plane. Yaw 0 faces -Z (up the screen); positive yaw
 * turns toward -X (screen left). This matches Three.js: rotation.y = yaw turns a model the same way.
 */
export function forwardOf(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** The yaw that faces along the ground direction (x, z). The opposite of forwardOf. */
export function yawToward(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

/** Wraps an angle into [-PI, PI], so differences always go the short way around. */
export function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
