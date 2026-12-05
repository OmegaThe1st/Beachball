import * as THREE from 'three';
import { COLORS } from '../world/constants';

export interface SceneContext {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
}

/** Creates the scene, the renderer (which draws to a <canvas>), and the lights. */
export function createScene(container: HTMLElement): SceneContext {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.sky);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // Ambient light: soft light from everywhere so shadowed areas are not pitch black.
  scene.add(new THREE.AmbientLight(0xffffff, 0.7));

  // Directional light: acts like the sun, and is the only light that casts shadows.
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(6, 14, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // The shadow camera must cover the whole court, otherwise shadows get cut off.
  sun.shadow.camera.left = -12;
  sun.shadow.camera.right = 12;
  sun.shadow.camera.top = 12;
  sun.shadow.camera.bottom = -12;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 40;
  scene.add(sun);

  return { scene, renderer };
}
