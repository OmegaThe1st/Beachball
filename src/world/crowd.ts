import * as THREE from 'three';
import { solveLimb } from '../entities/limbSolver';
import { createRandom, merge, painted } from './shapes';

// Soft colors: the players have to stand out against the crowd, so no pure blue or red.
const SHIRTS = [0xf3efe4, 0xb7c98f, 0xa9cbb7, 0xe9dca0, 0xc7b7d6, 0xd9d4c7, 0x9dbfc4, 0xe3b0a2];
const SKINS = [0xc98a5e, 0xe0ac84, 0x8d5a3b, 0xd9a27a];
const HAIRS = [0x2b1d14, 0x5a3418, 0xb98a3c, 0x17110d, 0x7a4a26];
const SHORTS = [0x5f7f86, 0x6b6660, 0x7f9a8c, 0x5d677c, 0xe9e4d6];
const HATS = [0xe6cf9c, 0xf3efe4, 0x8fb5ac];

// The body, in meters, with the same proportions as the players.
const THIGH = 0.43;
const SHIN = 0.42;
const UPPER_ARM = 0.29;
const FOREARM = 0.28;
const HIP_SIDE = 0.1;
const SHOULDER = { side: 0.2, height: 0.44 }; // from the hips, along the back
const NECK_HEIGHT = 0.5;
const ANKLE_HEIGHT = 0.07;

/** How far the place for the feet is below the seat. */
export const FOOT_DROP = 0.45;
const FEET = { ahead: 0.42, side: 0.13 }; // in front of the seat
const HIPS = { sitting: 0.1, standing: 0.9 }; // above the seat, and above the feet

const CHEER = {
  standShare: 0.7,   // of the people jump up. The others stay seated and clap
  maxDelay: 0.35,    // seconds before someone joins in
  standSeconds: 0.4,
  sitSeconds: 0.9,
  bounce: 0.07,      // meters
  perSecond: 1.7,    // bounces and waves
  clapsPerSecond: 3.2,
};
const HEAD_MAX_YAW = 1.1; // radians: how far people turn to follow the ball

export interface Seat {
  position: THREE.Vector3; // the top of the seat
  yaw: number;
}

/** What the hands do while watching, and while cheering on the feet. */
type Rest = 'knees' | 'lap' | 'leaning';
type Cheer = 'armsUp' | 'clap' | 'fist';

interface Person {
  place: THREE.Matrix4; // of the seat
  yaw: number;
  position: THREE.Vector3;
  size: number;
  rest: Rest;
  cheer: Cheer;
  stands: boolean;
  delay: number;
  phase: number;
  lean: number;
  hasHat: boolean;
  hasLongHair: boolean;
  up: number; // 0 = watching, 1 = cheering
}

// Reused for every person, every frame.
const hips = new THREE.Vector3();
const back = new THREE.Vector3(); // from the hips toward the neck
const start = new THREE.Vector3();
const target = new THREE.Vector3();
const bend = new THREE.Vector3();
const joint = new THREE.Vector3();
const end = new THREE.Vector3();
const cheerHand = new THREE.Vector3();
const direction = new THREE.Vector3();
const turn = new THREE.Quaternion();
const headTurn = new THREE.Quaternion();
const euler = new THREE.Euler();
const matrix = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);
const HIDDEN = new THREE.Vector3(0.0001, 0.0001, 0.0001);
const UP = new THREE.Vector3(0, 1, 0);
const SIDEWAYS = new THREE.Vector3(1, 0, 0);

/**
 * The people in the stands. They sit, follow the ball with their heads, and react to a point: most get up
 * and cheer, the rest clap. Each body part is one instanced mesh for the whole crowd.
 */
export class Crowd {
  readonly object = new THREE.Group();

  private readonly people: Person[];
  private readonly parts: Record<'torso' | 'hips' | 'head' | 'hair' | 'longHair' | 'hat' | 'thigh' | 'shin' | 'foot' | 'upperArm' | 'forearm', THREE.InstancedMesh>;
  private time = 0;
  private sinceCheer = 0; // seconds since the crowd began to cheer, or to settle
  private wasCheering = false;

  constructor(seats: readonly Seat[]) {
    const random = createRandom(11);
    const pick = <T>(options: readonly T[]): T => options[Math.floor(random() * options.length)];
    this.people = seats.map(({ position, yaw }) => {
      const size = 0.92 + 0.14 * random();
      const place = new THREE.Matrix4().compose(position, new THREE.Quaternion().setFromAxisAngle(UP, yaw), new THREE.Vector3().setScalar(size));
      return {
        place,
        yaw,
        position,
        size,
        rest: pick<Rest>(['knees', 'lap', 'leaning']),
        cheer: pick<Cheer>(['armsUp', 'armsUp', 'clap', 'fist']),
        stands: random() < CHEER.standShare,
        delay: random() * CHEER.maxDelay,
        phase: random(),
        lean: 0.1 * random(),
        hasHat: random() < 0.3,
        hasLongHair: random() < 0.45,
        up: 0,
      };
    });

    const colors = (options: readonly number[]): THREE.Color[] => this.people.map(() => new THREE.Color(pick(options)));
    const [shirts, skins, hairs, shorts, hats] = [SHIRTS, SKINS, HAIRS, SHORTS, HATS].map(colors);
    this.parts = {
      torso: this.add(createTorso(), shirts),
      hips: this.add([paintedWhite(new THREE.SphereGeometry(0.165, 10, 6).scale(1.1, 0.75, 0.82))], shorts),
      head: this.add(createHead(), skins),
      hair: this.add(createHair(), hairs),
      longHair: this.add([paintedWhite(new THREE.SphereGeometry(0.12, 10, 8).scale(1.05, 1.7, 0.6)).translate(0, 0.06, 0.09)], hairs),
      hat: this.add(createHat(), hats),
      thigh: this.add(createBone(THIGH, 0.095, 0.075), shorts, 2),
      shin: this.add(createBone(SHIN, 0.062, 0.042), skins, 2),
      foot: this.add([paintedWhite(new THREE.SphereGeometry(0.5, 6, 4).scale(0.11, 0.09, 0.26)).translate(0, -0.025, -0.07)], skins, 2),
      upperArm: this.add(createBone(UPPER_ARM, 0.066, 0.05), shirts, 2),
      forearm: this.add([...createBone(FOREARM, 0.044, 0.036), paintedWhite(new THREE.SphereGeometry(0.052, 6, 4)).translate(0, FOREARM + 0.03, 0)], skins, 2),
    };
    this.update(0, false, new THREE.Vector3());
  }

  /** @param lookAt what everyone watches, in world space */
  update(deltaSeconds: number, isCheering: boolean, lookAt: THREE.Vector3): void {
    this.time += deltaSeconds;
    this.sinceCheer = isCheering === this.wasCheering ? this.sinceCheer + deltaSeconds : 0;
    this.wasCheering = isCheering;
    this.people.forEach((person, index) => {
      if (this.sinceCheer >= person.delay) {
        const change = isCheering ? deltaSeconds / CHEER.standSeconds : -deltaSeconds / CHEER.sitSeconds;
        person.up = THREE.MathUtils.clamp(person.up + change, 0, 1);
      }
      this.pose(person, index, lookAt);
    });
    for (const part of Object.values(this.parts)) part.instanceMatrix.needsUpdate = true;
  }

  /** Works out one body, measured from the seat: forward is -Z. The feet stay where they are. */
  private pose(person: Person, index: number, lookAt: THREE.Vector3): void {
    const { lerp, smoothstep, clamp } = THREE.MathUtils;
    const { size, phase, rest, cheer, stands } = person;
    const { parts, time } = this;
    const excited = smoothstep(person.up, 0, 1);
    const standing = stands ? excited : 0;
    const floor = -FOOT_DROP / size;
    const beat = Math.sin(2 * Math.PI * (time * CHEER.perSecond + phase));
    const breath = Math.sin(time * 1.4 + phase * 20);

    // Getting up: the weight goes forward over the feet first, then up.
    hips.set(0, lerp(HIPS.sitting, floor + HIPS.standing, standing), -(FEET.ahead - 0.04) * smoothstep(standing, 0, 0.8));
    hips.y += CHEER.bounce * 0.5 * (beat - 1) * standing; // from the knees
    const sittingLean = (rest === 'leaning' ? 0.62 : 0.16) + person.lean;
    const lean = lerp(sittingLean, 0.04, excited) + 0.5 * Math.sin(Math.PI * standing) + 0.012 * breath;
    const sway = 0.03 * Math.sin(time * 0.6 + phase * 30);
    turn.setFromEuler(euler.set(-lean, 0, sway));
    back.copy(UP).applyQuaternion(turn);
    this.put(parts.torso, index, person, hips, turn);
    this.put(parts.hips, index, person, hips, turn);

    // The head stays level and turns toward the ball.
    const dx = lookAt.x - person.position.x;
    const dz = lookAt.z - person.position.z;
    const toBall = Math.atan2(-dx, -dz) - person.yaw;
    const headYaw = clamp(Math.atan2(Math.sin(toBall), Math.cos(toBall)), -HEAD_MAX_YAW, HEAD_MAX_YAW);
    const headPitch = clamp(Math.atan2(lookAt.y - person.position.y - 0.7, Math.hypot(dx, dz)), -0.3, 0.6);
    start.copy(hips).addScaledVector(back, NECK_HEIGHT);
    headTurn.setFromAxisAngle(UP, headYaw).multiply(turn.setFromAxisAngle(SIDEWAYS, headPitch));
    this.put(parts.head, index, person, start, headTurn);
    this.put(parts.hair, index, person, start, headTurn, ONE);
    this.put(parts.longHair, index, person, start, headTurn, person.hasLongHair ? ONE : HIDDEN);
    this.put(parts.hat, index, person, start, headTurn, person.hasHat ? ONE : HIDDEN);

    for (const [k, side] of [-1, 1].entries()) {
      const limb = index * 2 + k;

      // Legs
      start.set(side * HIP_SIDE, 0, 0).add(hips);
      target.set(side * FEET.side, floor + ANKLE_HEIGHT, -FEET.ahead);
      solveLimb(start, target, THIGH, SHIN, bend.set(side * 0.12, 0.35, -1), joint, end);
      this.putBone(parts.thigh, limb, person, start, joint);
      this.putBone(parts.shin, limb, person, joint, end);
      this.put(parts.foot, limb, person, end, turn.setFromAxisAngle(UP, -side * 0.2));
      const kneeX = joint.x;
      const kneeY = joint.y;
      const kneeZ = joint.z;

      // Arms: resting on the legs, or up for the cheer. Measured from the chest, so they follow the body.
      turn.setFromEuler(euler.set(-lean, 0, sway));
      start.set(side * SHOULDER.side, SHOULDER.height, 0).applyQuaternion(turn).add(hips);
      if (rest === 'lap') target.set(side * 0.06, kneeY + 0.05, lerp(kneeZ, hips.z, 0.45));
      else if (rest === 'knees') target.set(kneeX, kneeY + 0.1, kneeZ + 0.06);
      else target.set(side * 0.05, kneeY + 0.06, kneeZ - 0.08); // elbows on the knees, hands together
      this.cheerHand(cheer, stands, side, phase, beat).applyQuaternion(turn).add(hips);
      target.lerp(cheerHand, excited);
      solveLimb(start, target, UPPER_ARM, FOREARM, bend.set(side * 0.8, -0.5, lerp(0.35, -0.05, excited)), joint, end);
      this.putBone(parts.upperArm, limb, person, start, joint);
      this.putBone(parts.forearm, limb, person, joint, end);
    }
  }

  /** Where a hand is while cheering, from the hips. */
  private cheerHand(cheer: Cheer, stands: boolean, side: number, phase: number, beat: number): THREE.Vector3 {
    if (!stands || cheer === 'clap') {
      const apart = Math.abs(Math.sin(Math.PI * (this.time * CHEER.clapsPerSecond + phase)));
      return cheerHand.set(side * (0.03 + 0.13 * apart), SHOULDER.height - 0.02, -0.34);
    }
    if (cheer === 'fist' && side < 0) return cheerHand.set(side * 0.25, 0.14, -0.2);
    if (cheer === 'fist') return cheerHand.set(side * 0.27, SHOULDER.height + 0.34 + 0.12 * beat, -0.14);
    return cheerHand.set(side * (0.3 + 0.05 * beat), SHOULDER.height + 0.47, -0.08);
  }

  private putBone(part: THREE.InstancedMesh, index: number, person: Person, from: THREE.Vector3, to: THREE.Vector3): void {
    turn.setFromUnitVectors(UP, direction.subVectors(to, from).normalize());
    this.put(part, index, person, from, turn);
  }

  private put(part: THREE.InstancedMesh, index: number, { place }: Person, at: THREE.Vector3, rotation: THREE.Quaternion, scale = ONE): void {
    part.setMatrixAt(index, matrix.compose(at, rotation, scale).premultiply(place));
  }

  /** One mesh for a body part of everyone. `perPerson` is 2 for a limb: left, then right. */
  private add(shapes: THREE.BufferGeometry[], colors: readonly THREE.Color[], perPerson = 1): THREE.InstancedMesh {
    const material = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.9 });
    const mesh = new THREE.InstancedMesh(merge(shapes), material, colors.length * perPerson);
    for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, colors[Math.floor(i / perPerson)]);
    mesh.castShadow = true;
    mesh.frustumCulled = false; // its bounds are worked out only once, before anyone moves
    this.object.add(mesh);
    return mesh;
  }
}

function paintedWhite(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  return painted(geometry, 0xffffff); // the color comes from the instance
}

/** Narrower at the waist, with rounded shoulders. Its origin is between the hips. */
function createTorso(): THREE.BufferGeometry[] {
  return [
    paintedWhite(new THREE.CylinderGeometry(0.19, 0.155, 0.42, 10).scale(1, 1, 0.66)).translate(0, 0.24, 0),
    paintedWhite(new THREE.SphereGeometry(0.19, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 0.66)).translate(0, 0.45, 0),
  ];
}

/** With the neck. Its origin is where the neck leaves the shoulders. */
function createHead(): THREE.BufferGeometry[] {
  return [
    paintedWhite(new THREE.CylinderGeometry(0.05, 0.06, 0.14, 8)).translate(0, 0.03, 0),
    paintedWhite(new THREE.SphereGeometry(0.125, 12, 9).scale(1, 1.12, 1)).translate(0, 0.17, 0),
  ];
}

/** A cap of hair that comes down at the back. */
function createHair(): THREE.BufferGeometry[] {
  return [
    paintedWhite(new THREE.SphereGeometry(0.137, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2)).translate(0, 0.195, 0.014),
    paintedWhite(new THREE.SphereGeometry(0.12, 10, 7).scale(1, 1.15, 0.6)).translate(0, 0.14, 0.07),
  ];
}

function createHat(): THREE.BufferGeometry[] {
  return [
    paintedWhite(new THREE.CylinderGeometry(0.12, 0.148, 0.12, 12)).translate(0, 0.29, 0.01),
    paintedWhite(new THREE.CylinderGeometry(0.25, 0.26, 0.018, 14)).translate(0, 0.235, 0.01),
  ];
}

/** From its origin up local +Y, with a round joint at each end. */
function createBone(length: number, startRadius: number, endRadius: number): THREE.BufferGeometry[] {
  return [
    paintedWhite(new THREE.CylinderGeometry(endRadius, startRadius, length, 6, 1, true)).translate(0, length / 2, 0),
    paintedWhite(new THREE.SphereGeometry(startRadius, 6, 4)),
    paintedWhite(new THREE.SphereGeometry(endRadius, 6, 4)).translate(0, length, 0),
  ];
}
