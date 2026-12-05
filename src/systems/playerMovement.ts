import * as THREE from 'three';
import { KeyboardInput } from '../input/keyboard';
import { HALF_WIDTH, HALF_LENGTH, PLAYER_RADIUS, PLAYER_SPEED } from '../world/constants';

/** The rectangle (in X and Z) that the human's center is allowed to be inside. */
const BOUNDS = {
  minX: -HALF_WIDTH + PLAYER_RADIUS,
  maxX: HALF_WIDTH - PLAYER_RADIUS,
  minZ: PLAYER_RADIUS,              // stay on the +Z side; the net is at Z = 0
  maxZ: HALF_LENGTH - PLAYER_RADIUS,
};

/** Moves the player each frame based on WASD input. */
export class PlayerMovement {
  // Reused every frame to avoid creating garbage objects 60 times per second.
  private readonly direction = new THREE.Vector3();

  constructor(
    private readonly player: THREE.Object3D,
    private readonly input: KeyboardInput,
  ) {}

  update(deltaSeconds: number): void {
    // 1. Read the keys into a direction. World-axis mapping: W = -Z, S = +Z, A = -X, D = +X.
    this.direction.set(0, 0, 0);
    if (this.input.isPressed('KeyW')) this.direction.z -= 1;
    if (this.input.isPressed('KeyS')) this.direction.z += 1;
    if (this.input.isPressed('KeyA')) this.direction.x -= 1;
    if (this.input.isPressed('KeyD')) this.direction.x += 1;

    // 2. Normalize. W+D gives (1, 0, -1), whose length is sqrt(2) = 1.41. Dividing by the
    //    length makes it (0.71, 0, -0.71), length exactly 1. We skip it when no key is pressed,
    //    because dividing a zero-length vector by zero would produce NaN.
    if (this.direction.lengthSq() > 0) {
      this.direction.normalize();
    }

    // 3. Move: distance = speed * time. Multiplying by delta time keeps the speed the same
    //    on 60 Hz and 144 Hz screens.
    this.player.position.x += this.direction.x * PLAYER_SPEED * deltaSeconds;
    this.player.position.z += this.direction.z * PLAYER_SPEED * deltaSeconds;

    // 4. Clamp: force the position back inside the allowed rectangle. This one step
    //    handles both the court boundaries and the net.
    this.player.position.x = THREE.MathUtils.clamp(this.player.position.x, BOUNDS.minX, BOUNDS.maxX);
    this.player.position.z = THREE.MathUtils.clamp(this.player.position.z, BOUNDS.minZ, BOUNDS.maxZ);
  }
}
