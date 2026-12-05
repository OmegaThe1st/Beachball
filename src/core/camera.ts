import * as THREE from 'three';

// How many world units are visible vertically. Large enough to fit the full court
// (16 x 8) plus a margin, at the diagonal angle used below.
const VIEW_HEIGHT = 20;
const CAMERA_DISTANCE = 30;
const CAMERA_AZIMUTH_DEG = 45;    // rotation around the vertical (Y) axis
const CAMERA_ELEVATION_DEG = 40;  // how far the camera looks down (35-45 is the spec)

const deg = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * Orthographic camera: no perspective, so objects keep the same size regardless of
 * distance. That is what gives the "isometric" look.
 */
export function createCamera(aspect: number): THREE.OrthographicCamera {
  const camera = new THREE.OrthographicCamera(0, 0, 0, 0, 0.1, 100);
  applyFrustum(camera, aspect);

  // Spherical-to-Cartesian conversion: place the camera on a sphere around the court
  // center using an elevation angle (up from the ground) and an azimuth angle (around).
  const horizontal = CAMERA_DISTANCE * Math.cos(deg(CAMERA_ELEVATION_DEG));
  const height = CAMERA_DISTANCE * Math.sin(deg(CAMERA_ELEVATION_DEG));
  camera.position.set(
    horizontal * Math.sin(deg(CAMERA_AZIMUTH_DEG)),
    height,
    horizontal * Math.cos(deg(CAMERA_AZIMUTH_DEG)),
  );
  camera.lookAt(0, 0, 0);
  return camera;
}

/**
 * Sets the visible box. The height stays fixed; the width follows the window's aspect
 * ratio, so resizing never stretches or distorts the scene. If the window gets narrow,
 * we grow the height too so the whole court always fits.
 */
export function applyFrustum(camera: THREE.OrthographicCamera, aspect: number): void {
  const minWidth = 24; // horizontal space needed to keep the court visible
  const viewHeight = Math.max(VIEW_HEIGHT, minWidth / aspect);
  const viewWidth = viewHeight * aspect;

  camera.left = -viewWidth / 2;
  camera.right = viewWidth / 2;
  camera.top = viewHeight / 2;
  camera.bottom = -viewHeight / 2;
  camera.updateProjectionMatrix();
}
