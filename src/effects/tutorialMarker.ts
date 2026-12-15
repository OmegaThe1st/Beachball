import * as THREE from 'three';
import { Tutorial } from '../gameplay/tutorial';
import { createFlatMesh } from './flatMesh';

const RADIUS = 0.6; // m, the same as TUTORIAL.targetRadius
const PULSE_SECONDS = 1.5; // the guide pulses this long when a lesson names it
const PULSE_RATE = 3; // pulses per second

/** The ring on the sand a lesson asks the player to walk to. */
export class TutorialMarker {
  readonly object = createFlatMesh(new THREE.RingGeometry(RADIUS - 0.08, RADIUS, 48), 0xffe066);

  update(tutorial: Tutorial | null): void {
    const target = tutorial?.target ?? null;
    this.object.visible = target !== null;
    if (target === null || tutorial === null) return;
    this.object.position.x = target.x;
    this.object.position.z = target.z;
    const pulse = tutorial.guideAge < PULSE_SECONDS ? Math.abs(Math.sin(Math.PI * PULSE_RATE * tutorial.guideAge)) : 0;
    this.object.scale.setScalar(1 + 0.35 * pulse);
    this.object.material.opacity = 0.85;
  }
}
