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

  // A capsule looks the same from every side, so add a small "visor" on the front.
  // It shows which way the player faces. Local -Z is the front, and rotating the player
  // about Y (player.rotation.y = yaw) turns the visor with it.
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.2, 0.3),
    new THREE.MeshStandardMaterial({ color: 0xffffff }),
  );
  visor.position.set(0, 0.45, -(PLAYER_RADIUS + 0.02));
  player.add(visor);

  return player;
}
