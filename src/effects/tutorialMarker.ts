import * as THREE from 'three';
import { Tutorial } from '../gameplay/tutorial';
import { createFlatMesh } from './flatMesh';

const RADIUS = 0.6; // m, the same as TUTORIAL.targetRadius
const PULSE_SECONDS = 1.5; // the guide pulses this long when a lesson names it
const PULSE_RATE = 3; // pulses per second

// The arrow: a head and a shaft pointing down at the place, floating above it and bobbing so it catches the eye.
const ARROW_COLOR = 0xffe066;
const ARROW_HEIGHT = 1.1;   // m from the sand to the tip
const ARROW_BOB = 0.25;     // m up and down
const ARROW_BOB_RATE = 1.6; // bobs per second
const ARROW_SPIN = 1.2;     // radians per second, so it shows its shape from any angle

/** The ring on the sand a lesson asks the player to go to, and the arrow pointing at a place to go to. */
export class TutorialMarker {
  readonly object = new THREE.Group();
  private readonly ring = createFlatMesh(new THREE.RingGeometry(RADIUS - 0.08, RADIUS, 48), 0xffe066);
  private readonly arrow = new THREE.Group();
  private time = 0;

  constructor() {
    const material = new THREE.MeshBasicMaterial({ color: ARROW_COLOR });
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.5, 4), material);
    head.rotation.x = Math.PI; // the cone's point down
    head.position.y = 0.25;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.55, 0.14), material);
    shaft.position.y = 0.5 + 0.27;
    this.arrow.add(head, shaft);
    this.object.add(this.ring, this.arrow);
  }

  update(tutorial: Tutorial | null, realDeltaSeconds: number): void {
    this.time += realDeltaSeconds;
    const target = tutorial?.target ?? null;
    this.ring.visible = target !== null;
    if (target !== null && tutorial !== null) {
      this.ring.position.x = target.x;
      this.ring.position.z = target.z;
      const pulse = tutorial.guideAge < PULSE_SECONDS ? Math.abs(Math.sin(Math.PI * PULSE_RATE * tutorial.guideAge)) : 0;
      this.ring.scale.setScalar(1 + 0.35 * pulse);
      this.ring.material.opacity = 0.85;
    }

    const pointer = tutorial?.pointer ?? null;
    this.arrow.visible = pointer !== null;
    if (pointer === null) return;
    const bob = ARROW_BOB * 0.5 * (1 + Math.sin(2 * Math.PI * ARROW_BOB_RATE * this.time));
    this.arrow.position.set(pointer.x, ARROW_HEIGHT + bob, pointer.z);
    this.arrow.rotation.y = ARROW_SPIN * this.time;
  }
}
