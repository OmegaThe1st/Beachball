// TEMPORARY: compare the match camera with the old flat one, and hide the debug panels.
// To remove it later: delete this file, core/camera.ts and the viewDebug lines in main.ts.

import * as THREE from 'three';
import { applyFrustum, createCamera } from '../core/camera';

export interface ViewDebug {
  activeCamera(): THREE.Camera;
  resize(aspect: number): void;
}

export function installViewDebug(gameCamera: THREE.PerspectiveCamera): ViewDebug {
  const oldCamera = createCamera(gameCamera.aspect);
  let useOldCamera = false;
  let arePanelsHidden = false;

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyC') useOldCamera = !useOldCamera;
    if (event.code === 'KeyH') {
      arePanelsHidden = !arePanelsHidden;
      for (const panel of document.querySelectorAll<HTMLElement>('.debug-panel')) {
        panel.style.display = arePanelsHidden ? 'none' : 'block';
      }
    }
  });

  return {
    activeCamera: () => (useOldCamera ? oldCamera : gameCamera),
    resize: (aspect) => applyFrustum(oldCamera, aspect),
  };
}
