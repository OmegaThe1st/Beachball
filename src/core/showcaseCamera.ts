import * as THREE from 'three';

const FIELD_OF_VIEW_DEG = 32;
const DISTANCE = 4.4;     // m in front of the player, toward +Z
const HEIGHT = 1.55;      // m, the camera's eye
const LOOK_HEIGHT = 0.95; // m, the middle of the picture
/** Where the player stands across the screen, -1 left edge to 1 right edge: right of the menu panel. */
const SCREEN_X = 0.4;
/** Below this width-to-height ratio the panel covers the screen anyway, so the player is centered. */
const NARROW_ASPECT = 1.1;

/**
 * The start screen's camera: low and close behind the own baseline, looking down the court at the player, who stands
 * on the right so the menu panel on the left does not hide them. The court, the net and the sea fill the back.
 */
export class ShowcaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly target = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW_DEG, aspect, 0.3, 200);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Frames a player standing at `feet`. */
  update(feet: THREE.Vector3): void {
    const { camera, target } = this;
    const halfHeight = DISTANCE * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW_DEG / 2));
    const screenX = camera.aspect < NARROW_ASPECT ? 0 : SCREEN_X;
    const shift = screenX * halfHeight * camera.aspect; // the look point moves left, so the player shows right
    camera.position.set(feet.x - shift, HEIGHT, feet.z + DISTANCE);
    target.set(feet.x - shift, LOOK_HEIGHT, feet.z);
    camera.lookAt(target);
  }
}
