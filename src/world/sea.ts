import * as THREE from 'three';
import { COLORS } from './constants';

const SHORE_Z = -12.2;    // the middle of the shoreline, behind the far baseline
const HALF_EXTENT = 70;
const SEGMENTS = 160;     // along the shore
const SWASH = { distance: 0.45, seconds: 5.5 }; // how far the water runs up the sand, and how often
const FOAM_WIDTH = 0.28;
// The color at each distance from the shore. It ends further out than the camera ever sees.
const DEPTHS: [number, number][] = [[-80, COLORS.deepSea], [-16, COLORS.deepSea], [-4, COLORS.sea], [0, COLORS.shallow]];

// Small waves rolling in. They start out at sea, grow, and are gone before they reach the swash.
const WAVES = { count: 4, from: -30, to: SHORE_Z - 1.6, seconds: 16, width: 0.2, opacity: 0.55 };

/** The sand, the wet strip and the sea, whose edge slowly washes in and out. */
export class Sea {
  readonly object = new THREE.Group();

  private readonly water = new THREE.Group();
  private readonly waves: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private time = 0;

  constructor() {
    const sand = new THREE.Mesh(
      new THREE.PlaneGeometry(HALF_EXTENT * 2, HALF_EXTENT - SHORE_Z + 4).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: COLORS.sand, roughness: 1 }),
    );
    sand.position.z = (HALF_EXTENT + SHORE_Z - 4) / 2;
    sand.receiveShadow = true;

    const wet = new THREE.Mesh(
      createBand([[-4, COLORS.wetSand], [0.75, COLORS.wetSand]], shoreLine),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }),
    );
    wet.position.set(0, 0.004, SHORE_Z);
    wet.receiveShadow = true;

    const water = new THREE.Mesh(
      createBand(DEPTHS, shoreLine),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35 }),
    );
    const foam = new THREE.Mesh(createBand([[-FOAM_WIDTH, 0xffffff], [0.05, 0xffffff]], shoreLine), new THREE.MeshBasicMaterial({ color: 0xf4fbfb }));
    foam.position.y = 0.004;
    this.water.add(water, foam);
    this.object.add(sand, wet, this.water);

    for (let i = 0; i < WAVES.count; i++) {
      // Each is broken into separate crests, thin at the ends.
      const crest = (x: number): number => Math.max(0, Math.sin(x * 0.33 + i * 2.1) + 0.5 * Math.sin(x * 0.81 + i)) * WAVES.width;
      const wave = new THREE.Mesh(
        createBand([[0, 0xffffff], [1, 0xffffff]], (x) => 0.35 * Math.sin(x * 0.4 + i * 1.7), crest),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }),
      );
      wave.position.y = 0.03;
      this.waves.push(wave);
      this.object.add(wave);
    }
    this.update(0);
  }

  update(deltaSeconds: number): void {
    this.time += deltaSeconds;
    const wash = Math.sin((2 * Math.PI * this.time) / SWASH.seconds);
    this.water.position.set(0, 0.01, SHORE_Z + wash * SWASH.distance);
    this.waves.forEach((wave, i) => {
      const progress = (this.time / WAVES.seconds + i / WAVES.count) % 1;
      wave.position.z = THREE.MathUtils.lerp(WAVES.from, WAVES.to, progress);
      wave.material.opacity = Math.sin(Math.PI * progress) * WAVES.opacity;
    });
  }
}

/** How far the shoreline is from straight at `x`, in meters. */
function shoreLine(x: number): number {
  return 0.32 * Math.sin(x * 0.31 + 0.6) + 0.14 * Math.sin(x * 0.83) + 0.05 * Math.sin(x * 2.1);
}

/**
 * A flat strip along the shore. Each row is a distance toward the land and a color, from the sea
 * side to the land side so that it faces up; `offset` bends the strip,
 * less and less out at sea, and `widthAt` scales the rows along it.
 */
function createBand(rows: [number, number][], offset: (x: number) => number, widthAt = (_x: number): number => 1): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(1, 1, SEGMENTS, rows.length - 1);
  const { position } = geometry.attributes;
  const colors = new Float32Array(position.count * 3);
  const color = new THREE.Color();
  rows.forEach(([toLand, paint], row) => {
    for (let i = 0; i <= SEGMENTS; i++) {
      const index = row * (SEGMENTS + 1) + i;
      const x = (i / SEGMENTS - 0.5) * 2 * HALF_EXTENT;
      const bend = offset(x) * Math.max(1 + toLand / 20, 0);
      position.setXYZ(index, x, 0, toLand * widthAt(x) + bend);
      color.set(paint).toArray(colors, index * 3);
    }
  });
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const { normal } = geometry.attributes;
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0);
  return geometry;
}
