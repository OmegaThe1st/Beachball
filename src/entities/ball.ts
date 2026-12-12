import * as THREE from 'three';
import { COLORS } from '../world/constants';
import { BallState } from '../physics/ballState';

const PANEL_COUNT = 6; // wedge-shaped panels around the ball
const PANEL_COLORS = [COLORS.ballWhite, COLORS.ballYellow, COLORS.ballBlue];

/**
 * Low-poly beach volleyball: a faceted sphere whose triangles are colored in six wedge panels
 * (white, yellow, blue, repeated). The panels make the spin easy to see.
 */
function createBallMesh(radius: number): THREE.Mesh {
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

const SQUASH_FADE = 10;    // per second
const SQUASH_WOBBLE = 34;  // radians per second: it springs back and forth as it recovers

// Reused every frame.
const UP = new THREE.Vector3(0, 1, 0);
const spinAxis = new THREE.Vector3();
const frameRotation = new THREE.Quaternion();

/** Draws the ball: copies the physics state, spins it, and squashes it for a moment when it is hit. */
export class BallVisual {
  /** Turned so its local Y is the squash direction, then scaled. */
  readonly object = new THREE.Group();

  private readonly unturn = new THREE.Group(); // undoes that turn, so the spin below stays in world axes
  private readonly mesh: THREE.Mesh;
  private squashAmount = 0;
  private squashAge = 0;

  constructor(radius: number) {
    this.mesh = createBallMesh(radius);
    this.unturn.add(this.mesh);
    this.object.add(this.unturn);
  }

  /** Flattens the ball along `direction`. `amount` 0.3 = 30% flatter at first. */
  squash(direction: THREE.Vector3, amount: number): void {
    this.object.quaternion.setFromUnitVectors(UP, spinAxis.copy(direction).normalize());
    this.unturn.quaternion.copy(this.object.quaternion).invert();
    this.squashAmount = amount;
    this.squashAge = 0;
    this.applySquash();
  }

  update(state: BallState, deltaSeconds: number): void {
    this.object.position.copy(state.position);
    this.squashAge += deltaSeconds;
    this.applySquash();

    // angularVelocity is a vector: its direction is the axis and its length is radians per second,
    // so this frame's rotation is (length * deltaSeconds) radians about that axis.
    const spinSpeed = state.angularVelocity.length();
    if (spinSpeed > 1e-6 && deltaSeconds > 0) {
      spinAxis.copy(state.angularVelocity).divideScalar(spinSpeed);
      frameRotation.setFromAxisAngle(spinAxis, spinSpeed * deltaSeconds);
      // premultiply = rotate about a fixed WORLD axis, not about the mesh's own turned axes.
      this.mesh.quaternion.premultiply(frameRotation).normalize();
    }
  }

  private applySquash(): void {
    const flatten =
      this.squashAmount * Math.exp(-SQUASH_FADE * this.squashAge) * Math.cos(SQUASH_WOBBLE * this.squashAge);
    this.object.scale.set(1 + flatten / 2, 1 - flatten, 1 + flatten / 2); // bulges sideways as it flattens
  }
}
