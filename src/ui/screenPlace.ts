import * as THREE from 'three';

const projected = new THREE.Vector3();

/** Puts a fixed element's top left corner where a point in the world appears on the screen. */
export function placeOnScreen(
  element: HTMLElement,
  point: THREE.Vector3,
  camera: THREE.Camera,
  container: HTMLElement,
): void {
  projected.copy(point).project(camera);
  const rect = container.getBoundingClientRect();
  element.style.left = `${rect.left + ((projected.x + 1) / 2) * rect.width}px`;
  element.style.top = `${rect.top + ((1 - projected.y) / 2) * rect.height}px`;
}
