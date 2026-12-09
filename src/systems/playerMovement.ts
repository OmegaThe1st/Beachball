import * as THREE from 'three';
import { KeyboardInput } from '../input/keyboard';
import {
  HALF_LENGTH,
  HALF_WIDTH,
  PLAYER_ACCELERATION,
  PLAYER_AIR_DECELERATION,
  PLAYER_DECELERATION,
  PLAYER_MAX_SPEED,
  PLAYER_RADIUS,
} from '../world/constants';

/** The rectangle (in X and Z) that the human's center is allowed to be inside. */
const BOUNDS = {
  minX: -HALF_WIDTH + PLAYER_RADIUS,
  maxX: HALF_WIDTH - PLAYER_RADIUS,
  minZ: PLAYER_RADIUS,              // stay on the +Z side; the net is at Z = 0
  maxZ: HALF_LENGTH - PLAYER_RADIUS,
};

/**
 * Switches that gameplay (the action system) can flip to change how WASD behaves:
 * slower while charging an action, only some keys while serving, no steering in the air.
 */
export interface MovementControl {
  speedScale: number;       // 1 = full speed, 0.6 = 60% top speed
  allowLeftRight: boolean;  // A / D move the player
  allowForwardBack: boolean; // W / S move the player
  isAirborne: boolean;      // in the air: momentum fades slowly instead of braking
}

export function createMovementControl(): MovementControl {
  return { speedScale: 1, allowLeftRight: true, allowForwardBack: true, isAirborne: false };
}

/** Moves the player each frame based on WASD input, using a velocity with acceleration. */
export class PlayerMovement {
  // Reused every frame to avoid creating garbage objects 60 times per second.
  private readonly inputDirection = new THREE.Vector2();
  private readonly targetVelocity = new THREE.Vector2();
  private readonly velocityChange = new THREE.Vector2();

  /** Current velocity in world units per second: x = along court width, y = along court length (Z). */
  private readonly velocity = new THREE.Vector2();

  constructor(
    private readonly player: THREE.Object3D,
    private readonly input: KeyboardInput,
    private readonly control: MovementControl = createMovementControl(),
  ) {}

  update(deltaSeconds: number): void {
    // 1. Read the keys into a direction. World-axis mapping: W = -Z, S = +Z, A = -X, D = +X.
    //    (The Vector2's "y" holds the world Z value.)
    this.inputDirection.set(0, 0);
    if (this.control.allowForwardBack) {
      if (this.input.isPressed('KeyW')) this.inputDirection.y -= 1;
      if (this.input.isPressed('KeyS')) this.inputDirection.y += 1;
    }
    if (this.control.allowLeftRight) {
      if (this.input.isPressed('KeyA')) this.inputDirection.x -= 1;
      if (this.input.isPressed('KeyD')) this.inputDirection.x += 1;
    }

    // 2. Normalize so diagonals are not faster, then scale to get the TARGET velocity:
    //    the velocity we want to reach. No keys held means the target is zero (stop).
    const hasInput = this.inputDirection.lengthSq() > 0;
    if (hasInput) this.inputDirection.normalize();
    this.targetVelocity.copy(this.inputDirection).multiplyScalar(PLAYER_MAX_SPEED * this.control.speedScale);

    // 3. Move the CURRENT velocity toward the target, by at most (rate * deltaSeconds).
    //    Holding a key uses the acceleration rate; releasing uses the (stronger) deceleration rate.
    //    In the air nothing brakes you hard, so you drift on your takeoff momentum.
    const releaseRate = this.control.isAirborne ? PLAYER_AIR_DECELERATION : PLAYER_DECELERATION;
    const rate = hasInput ? PLAYER_ACCELERATION : releaseRate;
    this.moveVelocityToward(this.targetVelocity, rate * deltaSeconds);

    // 4. Move the position: distance = velocity * time.
    this.player.position.x += this.velocity.x * deltaSeconds;
    this.player.position.z += this.velocity.y * deltaSeconds;

    // 5. Clamp to the court. If a wall stopped us, also cancel the velocity pointing into it,
    //    so no hidden speed is stored up and moving away feels immediate.
    this.keepInsideBounds();
  }

  /**
   * Moves `velocity` in a straight line toward `target`, never overshooting.
   * Because it moves along a straight line between two points that are both within
   * max speed of the origin, the velocity can never exceed the max speed.
   */
  private moveVelocityToward(target: THREE.Vector2, maxChange: number): void {
    this.velocityChange.subVectors(target, this.velocity);
    const distance = this.velocityChange.length();

    if (distance <= maxChange) {
      // Close enough to arrive this frame: snap exactly to the target (so we stop at exactly 0).
      this.velocity.copy(target);
    } else {
      // Otherwise take a step of length maxChange in the direction of the target.
      this.velocity.addScaledVector(this.velocityChange, maxChange / distance);
    }
  }

  private keepInsideBounds(): void {
    const position = this.player.position;

    if (position.x < BOUNDS.minX) {
      position.x = BOUNDS.minX;
      this.velocity.x = Math.max(this.velocity.x, 0); // cannot keep moving toward -X
    } else if (position.x > BOUNDS.maxX) {
      position.x = BOUNDS.maxX;
      this.velocity.x = Math.min(this.velocity.x, 0); // cannot keep moving toward +X
    }

    if (position.z < BOUNDS.minZ) {
      position.z = BOUNDS.minZ;
      this.velocity.y = Math.max(this.velocity.y, 0); // cannot keep moving toward the net
    } else if (position.z > BOUNDS.maxZ) {
      position.z = BOUNDS.maxZ;
      this.velocity.y = Math.min(this.velocity.y, 0); // cannot keep moving toward the back line
    }
  }
}
