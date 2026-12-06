import * as THREE from 'three';
import { COLORS } from '../world/constants';
import { BallState } from '../physics/ballState';

const PANEL_COUNT = 6; // wedge-shaped panels around the ball
const PANEL_COLORS = [COLORS.ballWhite, COLORS.ballYellow, COLORS.ballBlue];

/**
 * Low-poly beach volleyball: a faceted sphere whose triangles are colored in six wedge panels
 * (white, yellow, blue, repeated). The panels make the spin easy to see.
 */
export function createBallMesh(radius: number): THREE.Mesh {
  // Few segments = visibly faceted = matches the low-poly style. 12 is divisible by 6 panels.
  const geometry = new THREE.SphereGeometry(radius, 12, 8).toNonIndexed();

  const positions = geometry.getAttribute('position');
  const colors = new Float32Array(positions.count * 3);
  const color = new THREE.Color();

  // Every 3 consecutive vertices form one triangle. Color each triangle by the wedge it sits in.
  for (let triangleStart = 0; triangleStart < positions.count; triangleStart += 3) {
    let centerX = 0;
    let centerZ = 0;
    for (let corner = 0; corner < 3; corner++) {
      centerX += positions.getX(triangleStart + corner);
      centerZ += positions.getZ(triangleStart + corner);
    }
    const angleAroundY = Math.atan2(centerZ, centerX); // -PI .. PI
    const wedge = Math.floor(((angleAroundY + Math.PI) / (2 * Math.PI)) * PANEL_COUNT) % PANEL_COUNT;
    color.set(PANEL_COLORS[wedge % PANEL_COLORS.length]);

    for (let corner = 0; corner < 3; corner++) {
      const offset = (triangleStart + corner) * 3;
      colors[offset] = color.r;
      colors[offset + 1] = color.g;
      colors[offset + 2] = color.b;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  return mesh;
}

// Reused every frame.
const spinAxis = new THREE.Vector3();
const frameRotation = new THREE.Quaternion();

/**
 * Copies the physics state onto the mesh (the "photo of the passport") and spins it.
 * angularVelocity is a vector: its direction is the axis and its length is radians per second,
 * so this frame's rotation is (length * deltaSeconds) radians about that axis.
 */
export function syncBallVisual(mesh: THREE.Mesh, state: BallState, deltaSeconds: number): void {
  mesh.position.copy(state.position);

  const spinSpeed = state.angularVelocity.length();
  if (spinSpeed > 1e-6 && deltaSeconds > 0) {
    spinAxis.copy(state.angularVelocity).divideScalar(spinSpeed);
    frameRotation.setFromAxisAngle(spinAxis, spinSpeed * deltaSeconds);
    // premultiply = rotate about a fixed WORLD axis, not about the mesh's own turned axes.
    mesh.quaternion.premultiply(frameRotation).normalize();
  }
}
