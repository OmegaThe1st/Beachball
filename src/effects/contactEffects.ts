import * as THREE from 'three';
import { COLORS, GRAVITY } from '../world/constants';

const GRAIN_COUNT = 48;
const GRAIN_SECONDS = 0.45;
const RING_SECONDS = 0.22;

interface Grain {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
}

/** Short bursts that make contact feel physical: a flash ring at the ball and sand thrown up by the feet. */
export class ContactEffects {
  readonly object = new THREE.Group();

  private readonly grains: Grain[] = [];
  private nextGrain = 0;
  private readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private ringAge = RING_SECONDS;
  private ringStrength = 0;

  constructor() {
    const geometry = new THREE.TetrahedronGeometry(0.035);
    const material = new THREE.MeshStandardMaterial({ color: COLORS.sand, flatShading: true });
    for (let i = 0; i < GRAIN_COUNT; i++) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.visible = false;
      this.grains.push({ mesh, velocity: new THREE.Vector3(), age: GRAIN_SECONDS });
      this.object.add(mesh);
    }

    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1, 28),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }),
    );
    this.ring.visible = false;
    this.object.add(this.ring);
  }

  /** A flash around the ball. `strength` 0..1 sets its size and brightness. */
  flash(at: THREE.Vector3, strength: number): void {
    this.ring.position.copy(at);
    this.ring.visible = true;
    this.ringAge = 0;
    this.ringStrength = strength;
  }

  /** Sand thrown outward from a point on the ground. */
  kickSand(at: THREE.Vector3, strength: number): void {
    const count = Math.round(THREE.MathUtils.lerp(6, 16, strength));
    for (let i = 0; i < count; i++) {
      const grain = this.grains[this.nextGrain];
      this.nextGrain = (this.nextGrain + 1) % GRAIN_COUNT;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.6 + Math.random() * 1.4;
      grain.velocity.set(Math.cos(angle) * speed, 1 + Math.random() * 1.8, Math.sin(angle) * speed);
      grain.mesh.position.set(at.x + Math.cos(angle) * 0.2, 0.03, at.z + Math.sin(angle) * 0.2);
      grain.mesh.rotation.set(angle, speed, 0);
      grain.mesh.visible = true;
      grain.age = 0;
    }
  }

  update(camera: THREE.Camera, deltaSeconds: number): void {
    for (const grain of this.grains) {
      if (!grain.mesh.visible) continue;
      grain.age += deltaSeconds;
      grain.velocity.y -= GRAVITY * deltaSeconds;
      grain.mesh.position.addScaledVector(grain.velocity, deltaSeconds);
      grain.mesh.scale.setScalar(Math.max(1 - grain.age / GRAIN_SECONDS, 0.01));
      if (grain.age >= GRAIN_SECONDS || grain.mesh.position.y < 0) grain.mesh.visible = false;
    }

    if (!this.ring.visible) return;
    this.ringAge += deltaSeconds;
    const progress = Math.min(this.ringAge / RING_SECONDS, 1);
    const eased = 1 - (1 - progress) ** 2; // bursts out, then slows
    this.ring.quaternion.copy(camera.quaternion); // always faces the camera
    this.ring.scale.setScalar(THREE.MathUtils.lerp(0.18, 0.35 + 0.4 * this.ringStrength, eased));
    this.ring.material.opacity = (1 - progress) * (0.35 + 0.6 * this.ringStrength);
    if (progress === 1) this.ring.visible = false;
  }
}
