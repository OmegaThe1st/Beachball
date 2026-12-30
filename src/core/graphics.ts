import * as THREE from 'three';

const STORAGE_KEY = 'beachball-graphics';
const SHADOW_MAP_SIZE = { high: 3072, low: 1024 };
const MAX_PIXEL_RATIO = { high: 2, low: 1 };

export type GraphicsLevel = 'high' | 'low';

/** How much work goes into the picture. Low is for slow computers; it only changes looks, never the game. */
export class Graphics {
  private current: GraphicsLevel = localStorage.getItem(STORAGE_KEY) === 'low' ? 'low' : 'high';

  /** @param crowd its shadows are left out on low */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly sun: THREE.DirectionalLight,
    private readonly crowd: THREE.Object3D,
  ) {
    this.apply();
  }

  get level(): GraphicsLevel {
    return this.current;
  }

  set level(level: GraphicsLevel) {
    this.current = level;
    localStorage.setItem(STORAGE_KEY, level);
    this.apply();
  }

  private apply(): void {
    const { current: level, sun } = this;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO[level]));
    sun.shadow.mapSize.setScalar(SHADOW_MAP_SIZE[level]);
    // Made again in the new size on the next frame.
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    this.crowd.traverse((part) => {
      part.castShadow = level === 'high';
    });
  }
}
