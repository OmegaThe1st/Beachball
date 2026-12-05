import * as THREE from 'three';

// --- Orientation (what the camera looks at) ---------------------------------------------
// A Three.js camera looks down its own -Z axis. Rotating around X by a NEGATIVE angle tips
// the nose downward. Yaw (Y) and roll (Z) stay at 0, so the court's X axis runs straight
// left-right on screen and its Z axis straight up-down (no diamond rotation).
const CAMERA_PITCH_DEG = 35;

// --- Framing (how much of the world fits on screen) -------------------------------------
// Orthographic projection ignores distance for size, so DISTANCE only needs to be large
// enough that the whole scene sits between the near and far clipping planes.
const CAMERA_DISTANCE = 30;
const VIEW_HEIGHT = 12;  // world units visible vertically (court spans ~9.2 on screen)
const MIN_VIEW_WIDTH = 11; // court is 8 wide (+ posts); keep it visible in narrow windows

const deg = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * Fixed orthographic 3/4 top-down camera: 35 degrees of downward pitch, no yaw, no roll.
 */
export function createCamera(aspect: number): THREE.OrthographicCamera {
  const camera = new THREE.OrthographicCamera(0, 0, 0, 0, 0.1, 100);
  applyFrustum(camera, aspect);

  // Orientation: set exactly as specified (X = -35 degrees, Y = 0, Z = 0).
  camera.rotation.set(-deg(CAMERA_PITCH_DEG), 0, 0);

  // Position: the view direction after that rotation is (0, -sin(pitch), -cos(pitch)).
  // Starting at the court center and walking BACKWARD along that direction by DISTANCE
  // puts the camera behind and above the court, with the center of the screen aimed at
  // the court center.
  camera.position.set(
    0,
    CAMERA_DISTANCE * Math.sin(deg(CAMERA_PITCH_DEG)),
    CAMERA_DISTANCE * Math.cos(deg(CAMERA_PITCH_DEG)),
  );
  return camera;
}

/**
 * Sets the visible box. The height stays fixed; the width follows the window's aspect
 * ratio, so resizing never stretches or distorts the scene. If the window gets narrow,
 * we grow the height too so the whole court always fits.
 */
export function applyFrustum(camera: THREE.OrthographicCamera, aspect: number): void {
  const viewHeight = Math.max(VIEW_HEIGHT, MIN_VIEW_WIDTH / aspect);
  const viewWidth = viewHeight * aspect;

  camera.left = -viewWidth / 2;
  camera.right = viewWidth / 2;
  camera.top = viewHeight / 2;
  camera.bottom = -viewHeight / 2;
  camera.updateProjectionMatrix();
}
