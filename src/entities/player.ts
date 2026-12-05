import * as THREE from 'three';
import { PLAYER_HEIGHT, PLAYER_RADIUS } from '../world/constants';

/**
 * Creates a capsule placeholder standing on the sand at (x, 0, z).
 * Used for both the human and the AI; only the color and start position differ.
 */
export function createPlayer(color: number, x: number, z: number): THREE.Mesh {
  // CapsuleGeometry(radius, length): `length` is only the straight middle section,
  // so the total height is length + 2 * radius (the two rounded caps).
  const bodyLength = PLAYER_HEIGHT - 2 * PLAYER_RADIUS;
  const geometry = new THREE.CapsuleGeometry(PLAYER_RADIUS, bodyLength, 6, 12);
  const material = new THREE.MeshStandardMaterial({ color });

  const player = new THREE.Mesh(geometry, material);
  // The capsule is centered on its middle, so lift it by half its height to touch the ground.
  player.position.set(x, PLAYER_HEIGHT / 2, z);
  player.castShadow = true;
  return player;
}
