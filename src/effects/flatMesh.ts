import * as THREE from 'three';

export type MarkerMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

/** A see-through shape lying on the sand. */
export function createFlatMesh(geometry: THREE.BufferGeometry, color = 0xffffff): MarkerMesh {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.025; // just above the lines, so they do not flicker together
  return mesh;
}
