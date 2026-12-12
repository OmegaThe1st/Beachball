import * as THREE from 'three';
import { CourtHalf } from '../physics/ballState';
import { MovementControl, createMovementControl } from '../systems/playerMovement';
import { MeterZones, Rating } from './timing';

/**
 * What the player is doing right now. Only one action runs at a time, so each state says
 * exactly which step of which action we are on (like a traffic light for the player).
 */
export type ActionState =
  | { kind: 'idle' }
  | { kind: 'setCharge'; elapsed: number }
  | { kind: 'setContact'; remaining: number; power: number }
  | { kind: 'spikePrep'; elapsed: number }
  | { kind: 'spikeSwing'; elapsed: number }
  | { kind: 'spikeContact'; remaining: number; rating: Rating; score: number }
  | { kind: 'digContact'; remaining: number }
  | { kind: 'serveReady' }
  | { kind: 'serveTiming'; elapsed: number }
  | { kind: 'recovering'; remaining: number };

export type ContactAction = 'set' | 'dig' | 'spike' | 'tip' | 'serve';

export interface ContactRecord {
  action: ContactAction;
  quality: number;   // 0..1, from how close the ball was to the ideal contact point
  distance: number;  // meters from the ideal contact point
  ballSpeed: number; // m/s right after contact
}

export interface PlayerFeedback {
  text: string;
  kind: 'good' | 'bad' | 'info';
  remaining: number; // seconds left on screen
}

export interface PlayerState {
  mesh: THREE.Object3D;       // the capsule. Its position is the player's position
  half: CourtHalf;
  yaw: number;                // facing: 0 = toward -Z (the net, for the human). See forwardOf
  jumpHeight: number;         // feet above the sand
  jumpVelocity: number;
  isAirborne: boolean;
  spikeAim: number;           // sideways shift of the spike target while airborne
  setZone: number | null;     // selected set target zone (1-6), or null = face the ball and set that way
  contactLockout: number;     // seconds until this player may touch the ball again
  lastContact: ContactRecord | null;
  feedback: PlayerFeedback | null;
  action: ActionState;
  movement: MovementControl;  // shared with PlayerMovement
}

export function createPlayerState(mesh: THREE.Object3D, half: CourtHalf): PlayerState {
  return {
    mesh,
    half,
    yaw: half === 'human' ? 0 : Math.PI,
    jumpHeight: 0,
    jumpVelocity: 0,
    isAirborne: false,
    spikeAim: 0,
    setZone: null,
    contactLockout: 0,
    lastContact: null,
    feedback: null,
    action: { kind: 'idle' },
    movement: createMovementControl(),
  };
}

/**
 * Unit vector the player faces, on the ground plane.
 * yaw 0 faces -Z (up the screen). It matches Three.js: mesh.rotation.y = yaw turns the model
 * the same way. Positive yaw turns toward -X (screen left), negative toward +X (screen right).
 */
export function forwardOf(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** +1 for the human's half (+Z), -1 for the AI's half (-Z). */
export function sideSign(half: CourtHalf): 1 | -1 {
  return half === 'human' ? 1 : -1;
}

export function startRecovery(player: PlayerState, seconds: number): void {
  player.action = { kind: 'recovering', remaining: seconds };
}

export function showFeedback(player: PlayerState, text: string, kind: PlayerFeedback['kind']): void {
  player.feedback = { text, kind, remaining: 0.9 };
}

/** Re-exported so action files can import everything they need from one place. */
export type { MeterZones };
