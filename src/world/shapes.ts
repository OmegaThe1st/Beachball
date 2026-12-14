import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type PaintAt = (center: THREE.Vector3) => number;

const color = new THREE.Color();
const center = new THREE.Vector3();

/** Colors a shape, in one color or face by face (`paint` gets the middle of each face), ready to be merged. */
export function painted(geometry: THREE.BufferGeometry, paint: number | PaintAt): THREE.BufferGeometry {
  const shape = geometry.index ? geometry.toNonIndexed() : geometry;
  shape.deleteAttribute('uv');
  shape.computeVertexNormals();
  const { position } = shape.attributes;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 3) {
    center.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      center.x += position.getX(i + k) / 3;
      center.y += position.getY(i + k) / 3;
      center.z += position.getZ(i + k) / 3;
    }
    color.set(typeof paint === 'number' ? paint : paint(center));
    for (let k = 0; k < 3; k++) color.toArray(colors, (i + k) * 3);
  }
  shape.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return shape;
}

export function box(x: number, y: number, z: number, width: number, height: number, depth: number, paint: number | PaintAt): THREE.BufferGeometry {
  return painted(new THREE.BoxGeometry(width, height, depth), paint).translate(x, y, z);
}

/** Moves a group of shapes to a place on the sand, turned by `yaw`. */
export function place(shapes: THREE.BufferGeometry[], x: number, z: number, yaw = 0): THREE.BufferGeometry {
  return merge(shapes).rotateY(yaw).translate(x, 0, z);
}

/** Many shapes as one, so they cost a single draw call. */
export function merge(shapes: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(shapes);
  if (!merged) throw new Error('Could not merge the shapes');
  return merged;
}

export function createPaintedMesh(shapes: THREE.BufferGeometry[]): THREE.Mesh {
  const mesh = new THREE.Mesh(
    merge(shapes),
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.DoubleSide }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** The same "random" numbers on every start, so the beach always looks the same. */
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}
