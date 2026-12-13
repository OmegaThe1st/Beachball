import * as THREE from 'three';
import { forwardOf } from '../gameplay/playerState';
import { solveLimb } from './limbSolver';

// Body measurements in meters. Standing straight, the top of the head is at about PLAYER_HEIGHT.
const THIGH = 0.43;
const SHIN = 0.42;
const UPPER_ARM = 0.29;
const FOREARM = 0.28;
const HIP = { x: 0.1, y: -0.02 };       // hip joint, from the pelvis center
const WAIST_HEIGHT = 0.08;              // where the chest pivots, above the pelvis center
const SHOULDER = { x: 0.21, y: 0.42 };  // from the waist
const NECK_HEIGHT = 0.47;               // where the head pivots, above the waist

/** Height of the ankle when the foot is flat on the sand. */
export const ANKLE_HEIGHT = 0.07;
/** Pelvis height with the legs nearly straight. */
export const STANDING_PELVIS_HEIGHT = 0.92;

/** Index into every [left, right] pair below. */
export const LEFT = 0;
export const RIGHT = 1;
/** -1 for the left side, +1 for the right, matching local X. */
export const SIDES = [-1, 1] as const;

export interface FootPose {
  ankle: THREE.Vector3;
  yaw: number;
  toeDown: number; // radians; positive = heel up, toes pointing down
}

/**
 * One complete body position. Positions and rotations use world axes, measured from the player's
 * point on the sand, except the hands, which are relative to the chest (x = right, y = up from the
 * shoulders, z = back), so they follow the body as it leans and twists.
 */
export interface RigPose {
  pelvis: THREE.Vector3;
  pelvisRotation: THREE.Quaternion;
  chestRotation: THREE.Quaternion;
  headRotation: THREE.Quaternion;
  feet: [FootPose, FootPose];
  hands: [THREE.Vector3, THREE.Vector3];
  elbowsForward: number; // 0 = elbows go out, down and back. 1 = out and forward, for hands overhead
  kneesDown: number; // 0 = knees bend the way the toes point. 1 = toward the sand, for a body lying flat
  elbowsUp: [number, number]; // 1 = elbow out to the side at shoulder height, for a cocked hitting arm
}

export function createRigPose(): RigPose {
  const foot = (): FootPose => ({ ankle: new THREE.Vector3(0, ANKLE_HEIGHT, 0), yaw: 0, toeDown: 0 });
  return {
    pelvis: new THREE.Vector3(0, STANDING_PELVIS_HEIGHT, 0),
    pelvisRotation: new THREE.Quaternion(),
    chestRotation: new THREE.Quaternion(),
    headRotation: new THREE.Quaternion(),
    feet: [foot(), foot()],
    hands: [new THREE.Vector3(), new THREE.Vector3()],
    elbowsForward: 0,
    kneesDown: 0,
    elbowsUp: [0, 0],
  };
}

function waistOf(pose: RigPose, out: THREE.Vector3): THREE.Vector3 {
  return out.set(0, WAIST_HEIGHT, 0).applyQuaternion(pose.pelvisRotation).add(pose.pelvis);
}

/** Converts a point measured from the player's feet to the space of `pose.hands`. Pose the pelvis and chest first. */
export function toHandSpace(pose: RigPose, point: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.subVectors(point, waistOf(pose, waist)).applyQuaternion(unturn.copy(pose.chestRotation).invert());
  out.y -= SHOULDER.y;
  return out;
}

/** A player's colors. */
export interface PlayerLook {
  jersey: number;
  shorts: number;
  skin: number;
  hair: number;
}

interface Limb {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
}

// Reused every frame.
const UP = new THREE.Vector3(0, 1, 0);
const waist = new THREE.Vector3();
const unturn = new THREE.Quaternion();
const start = new THREE.Vector3();
const target = new THREE.Vector3();
const bendToward = new THREE.Vector3();
const overheadElbow = new THREE.Vector3();
const cockedElbow = new THREE.Vector3();
const joint = new THREE.Vector3();
const end = new THREE.Vector3();
const direction = new THREE.Vector3();

/** The player's body parts. `apply` places them all to match a pose; it makes no decisions of its own. */
export class PlayerRig {
  readonly root = new THREE.Group();

  private readonly pelvis = new THREE.Group();
  private readonly chest = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly legs: [Limb, Limb];
  private readonly arms: [Limb, Limb];
  private readonly feet: [THREE.Object3D, THREE.Object3D];

  constructor(look: PlayerLook) {
    const material = (color: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85 });
    const skin = material(look.skin);
    const shorts = material(look.shorts);

    this.buildTorso(material(look.jersey), shorts, skin);
    this.buildHead(skin, material(look.hair), material(0xffffff));
    this.legs = [buildLeg(skin, shorts), buildLeg(skin, shorts)];
    this.arms = [buildArm(skin), buildArm(skin)];
    this.feet = [buildFoot(skin), buildFoot(skin)];

    this.root.add(this.pelvis, this.chest, this.head, ...this.feet);
    for (const limb of [...this.legs, ...this.arms]) this.root.add(limb.upper, limb.lower);
    this.root.traverse((part) => {
      part.castShadow = true;
    });
  }

  apply(pose: RigPose): void {
    this.pelvis.position.copy(pose.pelvis);
    this.pelvis.quaternion.copy(pose.pelvisRotation);

    waistOf(pose, waist);
    this.chest.position.copy(waist);
    this.chest.quaternion.copy(pose.chestRotation);

    this.head.position.set(0, NECK_HEIGHT, 0).applyQuaternion(pose.chestRotation).add(waist);
    this.head.quaternion.copy(pose.headRotation);

    for (const index of [LEFT, RIGHT]) {
      this.placeLeg(index, pose);
      this.placeArm(index, pose);
    }
  }

  private placeLeg(index: number, pose: RigPose): void {
    const foot = pose.feet[index];
    start.set(SIDES[index] * HIP.x, HIP.y, 0).applyQuaternion(pose.pelvisRotation).add(pose.pelvis);
    const toes = forwardOf(foot.yaw);
    bendToward.set(toes.x, 0.1 - 2 * pose.kneesDown, toes.z);
    solveLimb(start, foot.ankle, THIGH, SHIN, bendToward, joint, end);

    placeBone(this.legs[index].upper, start, joint);
    placeBone(this.legs[index].lower, joint, end);
    this.feet[index].position.copy(end);
    this.feet[index].rotation.set(-foot.toeDown, foot.yaw, 0, 'YXZ');
  }

  private placeArm(index: number, pose: RigPose): void {
    const side = SIDES[index];
    const hand = pose.hands[index];
    start.set(side * SHOULDER.x, SHOULDER.y, 0).applyQuaternion(pose.chestRotation).add(waist);
    target.set(hand.x, SHOULDER.y + hand.y, hand.z).applyQuaternion(pose.chestRotation).add(waist);
    bendToward
      .set(side * 0.45, -0.6, 0.8)
      .lerp(overheadElbow.set(side * 0.8, -0.3, -0.6), pose.elbowsForward)
      .lerp(cockedElbow.set(side * 0.9, 0.25, 0.5), pose.elbowsUp[index])
      .applyQuaternion(pose.chestRotation);
    solveLimb(start, target, UPPER_ARM, FOREARM, bendToward, joint, end);

    placeBone(this.arms[index].upper, start, joint);
    placeBone(this.arms[index].lower, joint, end);
  }

  private buildTorso(jersey: THREE.Material, shorts: THREE.Material, skin: THREE.Material): void {
    const hips = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.175, 0.2, 10), shorts);
    hips.scale.z = 0.75;
    hips.position.y = 0.01;
    this.pelvis.add(hips);

    const shirt = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.46, 10), jersey);
    shirt.scale.z = 0.65;
    shirt.position.y = 0.21;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 8), skin);
    neck.position.y = 0.48;
    this.chest.add(shirt, neck);
  }

  /** A beach player wears a sun visor. Its brim also shows which way they look. */
  private buildHead(skin: THREE.Material, hair: THREE.Material, visor: THREE.Material): void {
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 9), skin);
    face.scale.y = 1.12;
    face.position.y = 0.17;
    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.146, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), hair);
    hairCap.position.set(0, 0.195, 0.012);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.045, 12), visor);
    band.position.y = 0.205;
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.018, 0.13), visor);
    brim.position.set(0, 0.195, -0.19);
    this.head.add(face, hairCap, band, brim);
  }
}

function buildLeg(skin: THREE.Material, shorts: THREE.Material): Limb {
  const upper = buildBone(THIGH, 0.085, 0.065, skin);
  const shortsLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.118, 0.27, 9), shorts);
  shortsLeg.position.y = 0.13;
  const shortsTop = new THREE.Mesh(new THREE.SphereGeometry(0.114, 9, 6), shorts); // covers the hip joint
  upper.add(shortsLeg, shortsTop);
  return { upper, lower: buildBone(SHIN, 0.065, 0.045, skin) };
}

function buildArm(skin: THREE.Material): Limb {
  const lower = buildBone(FOREARM, 0.048, 0.038, skin);
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 8, 6), skin);
  hand.position.y = FOREARM + 0.03;
  lower.add(hand);
  return { upper: buildBone(UPPER_ARM, 0.06, 0.048, skin), lower };
}

/** A bare foot. Its origin is the ankle and the toes point along local -Z. */
function buildFoot(skin: THREE.Material): THREE.Object3D {
  const foot = new THREE.Group();
  const sole = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), skin);
  sole.scale.set(0.11, 0.085, 0.27);
  sole.position.set(0, -0.03, -0.07);
  foot.add(sole);
  return foot;
}

/** A tapered limb part running from its origin up local +Y, with a round joint at each end. */
function buildBone(length: number, startRadius: number, endRadius: number, material: THREE.Material): THREE.Object3D {
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(endRadius, startRadius, length, 8), material);
  shaft.position.y = length / 2;
  const startJoint = new THREE.Mesh(new THREE.SphereGeometry(startRadius, 8, 6), material);
  const endJoint = new THREE.Mesh(new THREE.SphereGeometry(endRadius, 8, 6), material);
  endJoint.position.y = length;

  const bone = new THREE.Group();
  bone.add(shaft, startJoint, endJoint);
  return bone;
}

/** Puts a bone at `from`, pointing at `to`. */
function placeBone(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
  bone.position.copy(from);
  bone.quaternion.setFromUnitVectors(UP, direction.subVectors(to, from).normalize());
}
