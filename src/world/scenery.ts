import * as THREE from 'three';
import { Crowd, FOOT_DROP, Seat } from './crowd';
import { Sea } from './sea';
import { box, createPaintedMesh, createRandom, merge, painted, place } from './shapes';

// Everything stays this far from the sidelines, where a dive can still end.
const STAND = {
  x: 7,            // the front row
  fromZ: -7.6,
  toZ: 0.6,
  rows: 3,
  rowDepth: 0.85,
  rowRise: 0.42,
  firstRow: 0.45,  // height of the seat
  seatSpacing: 0.72,
  filled: 0.72,    // share of the seats taken
};

const PALMS: readonly { x: number; z: number; height: number; bend: number }[] = [
  { x: -11, z: -1, height: 4.2, bend: 0.9 },
  { x: 11.2, z: -2.6, height: 4.6, bend: -1 },
  { x: -9.2, z: 3.4, height: 3.8, bend: -0.7 },
  { x: 9.4, z: 3, height: 4, bend: 0.8 },
  { x: -13.4, z: -6.5, height: 4.4, bend: 0.8 },
  { x: 14, z: -7, height: 4.2, bend: -0.6 },
];
const PALM_SWAY = { angle: 0.035, perSecond: 0.22 };

const WOOD = 0xc49a6c;
const DARK_WOOD = 0x8f6b48;
const BOATS: readonly { x: number; z: number; speed: number; sail: number }[] = [
  { x: -9, z: -19, speed: 0.22, sail: 0xfff6e0 },
  { x: 12, z: -27, speed: -0.3, sail: 0xf6b26b },
];
const BOAT_RANGE = 30; // meters from the middle, then it comes in again from the other side

/** Everything around the court: the sea, the stands with their crowd, palms, umbrellas and boats. Only to look at. */
export class Scenery {
  readonly object = new THREE.Group();

  private readonly sea = new Sea();
  private readonly crowd: Crowd;
  private readonly crowns: THREE.Mesh[] = [];
  private readonly boats: THREE.Mesh[] = [];
  private time = 0;

  constructor() {
    const seats: Seat[] = [];
    const still: THREE.BufferGeometry[] = [...createStand(-1, seats), ...createStand(1, seats), ...createBeachLife(), createLifeguardTower()];
    for (const palm of PALMS) still.push(this.plantPalm(palm));
    this.crowd = new Crowd(seats);
    this.object.add(this.sea.object, createPaintedMesh(still), this.crowd.object);

    for (const { x, z, sail } of BOATS) {
      const boat = createPaintedMesh(createBoat(sail));
      boat.position.set(x, 0, z);
      this.boats.push(boat);
      this.object.add(boat);
    }
  }

  /** @param lookAt what the crowd watches, in world space */
  update(deltaSeconds: number, isCrowdCheering: boolean, lookAt: THREE.Vector3): void {
    this.time += deltaSeconds;
    this.sea.update(deltaSeconds);
    this.crowd.update(deltaSeconds, isCrowdCheering, lookAt);
    this.crowns.forEach((crown, i) => {
      const wind = 2 * Math.PI * PALM_SWAY.perSecond * this.time + i * 1.3;
      crown.rotation.set(PALM_SWAY.angle * Math.sin(wind * 0.8), 0, PALM_SWAY.angle * Math.sin(wind));
    });
    this.boats.forEach((boat, i) => {
      const { speed } = BOATS[i];
      boat.position.x += speed * deltaSeconds;
      if (boat.position.x * Math.sign(speed) > BOAT_RANGE) boat.position.x = -Math.sign(speed) * BOAT_RANGE;
      boat.rotation.z = 0.04 * Math.sin(this.time * 0.9 + i * 2);
    });
  }

  /** Adds the crown, which sways, and returns the trunk, which does not. */
  private plantPalm({ x, z, height, bend }: (typeof PALMS)[number]): THREE.BufferGeometry {
    const pieces = 7;
    const spine = (share: number): THREE.Vector3 => new THREE.Vector3(x + bend * share * share, height * share, z);
    const trunk: THREE.BufferGeometry[] = [];
    for (let i = 0; i < pieces; i++) {
      const from = spine(i / pieces);
      const way = spine((i + 1) / pieces).sub(from);
      const radius = 0.15 - 0.07 * (i / pieces);
      const piece = painted(new THREE.CylinderGeometry(radius, radius * 0.82, way.length() + 0.02, 7), i % 2 ? 0xa17c55 : 0x92704c);
      piece.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.clone().normalize()));
      const middle = from.addScaledVector(way, 0.5);
      trunk.push(piece.translate(middle.x, middle.y, middle.z));
    }

    const crown = createPaintedMesh(createFronds(x));
    crown.position.copy(spine(1));
    this.crowns.push(crown);
    this.object.add(crown);
    return merge(trunk);
  }
}

/** Long leaves that rise a little and then hang down, and a few coconuts. */
function createFronds(seed: number): THREE.BufferGeometry[] {
  const count = 9;
  const random = createRandom(Math.round(Math.abs(seed) * 100));
  const shapes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const length = 1.6 + 0.4 * random();
    const droop = 0.9 + 0.5 * random();
    const leaf = new THREE.PlaneGeometry(1, 1, 2, 6);
    const { position } = leaf.attributes;
    for (let k = 0; k < position.count; k++) {
      const along = position.getY(k) + 0.5;
      const across = position.getX(k) * 2; // -1 to 1, with a raised rib at 0
      const halfWidth = 0.2 * Math.sin(Math.PI * Math.min(0.12 + along * 0.88, 1)) + 0.01;
      const height = 0.5 * along - droop * along * along - Math.abs(across) * 0.1;
      position.setXYZ(k, across * halfWidth, height, -along * length);
    }
    shapes.push(painted(leaf, i % 2 ? 0x4f9a4b : 0x63ad55).rotateY((i / count) * 2 * Math.PI + 0.3 * random()));
  }
  for (let i = 0; i < 3; i++) {
    shapes.push(painted(new THREE.IcosahedronGeometry(0.11, 1), 0x6b4a2f).translate(0.14 * Math.cos(i * 2.1), -0.1, 0.14 * Math.sin(i * 2.1)));
  }
  return shapes;
}

/** Wooden steps beside the court. `side` is -1 for the left one. Writes down where people sit. */
function createStand(side: number, seats: Seat[]): THREE.BufferGeometry[] {
  const { x, fromZ, toZ, rows, rowDepth, rowRise, firstRow, seatSpacing, filled } = STAND;
  const random = createRandom(side + 5);
  const length = toZ - fromZ;
  const middle = (fromZ + toZ) / 2;
  const shapes: THREE.BufferGeometry[] = [];
  for (let row = 0; row < rows; row++) {
    const rowX = side * (x + row * rowDepth);
    const height = firstRow + row * rowRise;
    shapes.push(box(rowX, height - 0.04, middle, 0.46, 0.08, length, WOOD));
    shapes.push(box(rowX + side * 0.12, height / 2 - 0.05, middle, 0.08, height - 0.1, length - 0.1, DARK_WOOD));
    // Boards for the feet, filling the gap to the row in front. The first row has its feet on the sand.
    if (row > 0) shapes.push(box(rowX - side * 0.43, height - FOOT_DROP - 0.03, middle, 0.4, 0.06, length, 0xb58b5f));
    for (let z = fromZ + seatSpacing / 2; z < toZ; z += seatSpacing) {
      if (random() > filled) continue;
      const position = new THREE.Vector3(rowX, height, z + 0.12 * (random() - 0.5));
      seats.push({ position, yaw: (side * Math.PI) / 2 + 0.15 * (random() - 0.5) });
    }
  }
  return shapes;
}

/** Umbrellas, towels, cool boxes and surfboards, between the stands and the water. */
function createBeachLife(): THREE.BufferGeometry[] {
  return [
    place(createUmbrella(0xf28c6a, 0xfff6e8), -7.6, -9.6),
    place(createTowel(0x7fc4bd, 0xffffff), -6.5, -9.3, 0.2),
    place(createUmbrella(0xf4c95d, 0xfff6e8), -11.2, -9.2),
    place(createTowel(0xf0a58f, 0xfff0d8), -10, -9.6, -0.15),
    place(createTowel(0xf6d98a, 0xffffff), -12.4, -9.4, 0.1),
    place([box(0, 0.17, 0, 0.55, 0.34, 0.36, 0x5fa8a0), box(0, 0.37, 0, 0.58, 0.07, 0.39, 0xf7f3ea)], -8.7, -8.9, 0.4),
    place(createUmbrella(0x6fbfb3, 0xfff6e8), 7.4, -9.8),
    place(createTowel(0xf4c95d, 0xffffff), 8.5, -9.5, -0.2),
    place(createTowel(0xc7b7d6, 0xffffff), 6.3, -10, 0.15),
    ...[0xf28c6a, 0x6fbfb3, 0xf4e3a1].map((color, i) => place(createSurfboard(color), 10.4 + i * 0.62, -8.4 - i * 0.1, 0.15 * i)),
    place([box(0, 0.17, 0, 0.55, 0.34, 0.36, 0xf28c6a), box(0, 0.37, 0, 0.58, 0.07, 0.39, 0xf7f3ea)], 6.5, 2, 0.2),
    place(createTowel(0x7fc4bd, 0xffffff), -6.9, 2.2, 1.5),
  ];
}

function createUmbrella(color: number, other: number): THREE.BufferGeometry[] {
  const sections = 10;
  const stripes = (at: THREE.Vector3): number =>
    Math.floor(((Math.atan2(at.z, at.x) + Math.PI) / (2 * Math.PI)) * sections) % 2 ? color : other;
  return [
    painted(new THREE.CylinderGeometry(0.03, 0.03, 1.8, 6), 0xf2ede0).translate(0, 0.9, 0),
    painted(new THREE.ConeGeometry(1.15, 0.45, sections, 1, true), stripes).translate(0, 1.75, 0).rotateZ(0.12),
  ];
}

function createTowel(color: number, stripe: number): THREE.BufferGeometry[] {
  return [-2, -1, 0, 1, 2].map((i) => box(0, 0.02, i * 0.36, 0.8, 0.025, 0.36, i % 2 ? stripe : color));
}

/** Standing upright in the sand. */
function createSurfboard(color: number): THREE.BufferGeometry[] {
  const stripe = (at: THREE.Vector3): number => (Math.abs(at.x) < 0.07 ? 0xfffaf0 : color);
  return [painted(new THREE.SphereGeometry(1, 12, 10).scale(0.26, 1, 0.05), stripe).translate(0, 0.85, 0).rotateX(-0.12)];
}

function createLifeguardTower(): THREE.BufferGeometry {
  const legs = [-0.8, 0.8].flatMap((x) => [-0.7, 0.7].map((z) => box(x, 0.6, z, 0.12, 1.2, 0.12, DARK_WOOD)));
  const planks = (at: THREE.Vector3): number => (Math.floor((at.y - 10) / 0.4) % 2 ? 0xfff6e8 : 0xf6e7cf);
  return place(
    [
      ...legs,
      box(0, 1.25, 0.15, 2.1, 0.1, 2, WOOD),
      box(0, 1.95, -0.1, 1.6, 1.3, 1.3, planks),
      box(0, 2.05, 0.56, 1, 0.55, 0.06, 0x4f6f78),
      box(0, 2.66, 0, 2, 0.12, 1.9, 0xf28c6a),
      box(0.95, 1.6, 1.1, 0.06, 0.6, 0.06, DARK_WOOD),
      box(-0.95, 1.6, 1.1, 0.06, 0.6, 0.06, DARK_WOOD),
      box(0, 1.88, 1.1, 1.96, 0.06, 0.06, DARK_WOOD),
      ...[0, 1, 2, 3].map((i) => box(0, 0.25 + i * 0.27, 1.75 - i * 0.16, 0.7, 0.06, 0.16, WOOD)),
    ],
    13,
    -10.2,
    -0.35,
  );
}

function createBoat(sail: number): THREE.BufferGeometry[] {
  const cloth = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0.1, 0.6, 0, 0.1, 3, 0, 1.3, 0.6, 0, -0.1, 0.6, 0, -0.9, 0.6, 0, -0.1, 2.5, 0], 3),
  );
  return [
    painted(new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1.4, 0.4, 0.45), 0xfffaf0).translate(0, 0.35, 0),
    box(0, 0.36, 0, 2.2, 0.05, 0.5, WOOD),
    box(0, 1.7, 0, 0.06, 2.7, 0.06, DARK_WOOD),
    painted(cloth, sail),
  ];
}
