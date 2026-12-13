// TEMPORARY: compare the match camera with the old flat one, and hide the debug panels.
// To remove it later: delete this file, core/camera.ts and the viewDebug lines in main.ts.

import * as THREE from 'three';
import { applyFrustum, createCamera } from '../core/camera';
import { onDebugKey, onDebugOff, togglePanels } from './debugMode';

export interface ViewDebug {
  activeCamera(): THREE.Camera;
  resize(aspect: number): void;
}

export function installViewDebug(gameCamera: THREE.PerspectiveCamera): ViewDebug {
  const oldCamera = createCamera(gameCamera.aspect);
  let useOldCamera = false;

  onDebugKey((code) => {
    if (code === 'KeyC') useOldCamera = !useOldCamera;
    if (code === 'KeyH') togglePanels();
  });
  onDebugOff(() => {
    useOldCamera = false;
  });

  return {
    activeCamera: () => (useOldCamera ? oldCamera : gameCamera),
    resize: (aspect) => applyFrustum(oldCamera, aspect),
  };
}
