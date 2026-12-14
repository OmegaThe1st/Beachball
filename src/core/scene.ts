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

  // Light from everywhere, so shadowed areas are not pitch black: bluish from the sky, warm from the sand.
  scene.add(new THREE.HemisphereLight(0xe3f3ff, 0xe6c890, 1.5));

  // Directional light: acts like the sun, and is the only light that casts shadows.
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.1);
  sun.position.set(6, 14, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(3072, 3072);
  // The shadow camera must cover the court and what stands around it, otherwise shadows get cut off.
  sun.shadow.camera.left = -17;
  sun.shadow.camera.right = 17;
  sun.shadow.camera.top = 14;
  sun.shadow.camera.bottom = -14;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 40;
  sun.shadow.normalBias = 0.03; // keeps lit surfaces from shading themselves in stripes
  scene.add(sun);

  return { scene, renderer };
}
