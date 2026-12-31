import * as THREE from 'three';
import { forwardOf, wrapAngle, yawToward } from '../gameplay/playerState';
import { PLAYER_MAX_SPEED } from '../world/constants';
import { Keyframe, sampleKeyframes } from './keyframes';
import { ANKLE_HEIGHT, FootPose, LEFT, RIGHT, SIDES } from './playerRig';

// Running and walking. A "cycle" is one step with each foot.
const CYCLE_LENGTH = { slow: 0.9, fast: 2.3 };   // meters covered per cycle
const GROUND_SHARE = { slow: 0.6, fast: 0.34 };  // part of the cycle each foot spends on the sand
const FOOT_LIFT = { slow: 0.07, fast: 0.24 };    // meters
const RUN_HALF_WIDTH = 0.09;                     // feet land close to the center line when running
const HEEL_RISE = 0.09;                          // the heel comes up before the foot pushes off
const PUSH_OFF_TOE_DOWN = 0.6;                   // radians

// Standing.
const STAND_HALF_WIDTH = 0.21;
const CROUCH_EXTRA_WIDTH = 0.16;  // each foot goes this much wider in a full crouch
const STAND_TOE_OUT = 0.2;        // radians
const STEP_LIFT = 0.07;
const STEP_WHEN_OFF_BY = 0.13;    // meters from where the foot should be before it steps there
const STEP_WHEN_TWISTED_BY = 0.5; // radians

// Switching between the two. The gap keeps them from flickering back and forth.
const START_RUNNING_SPEED = 0.7;
const STOP_RUNNING_SPEED = 0.5;
const MOVED_AWAY = 2; // meters from body to foot: the player was put somewhere else, so start over there
const CATCH_UP_RATE = 16; // per second: how fast a foot slides out of its old place into the run

// A spike approach is three steps, in seconds from takeoff: an unhurried first step with the lead foot,
// a long low gathering stride onto the hitting side's foot, then the lead foot snaps in beside it.
// Places are measured from the takeoff point. The first step's time and place depend on the approach.
const SPIKE_FIRST = { lift: 0.08, ahead: 0.28, sideways: 0.12 };
const SPIKE_GATHER = { to: -0.2, lift: 0.13, ahead: -0.04, sideways: 0.2 };
const SPIKE_CLOSE = { from: -0.29, to: -0.08, lift: 0.1, ahead: 0.2, sideways: 0.2 };
const SPIKE_SWAP = 0.05;     // the gathering foot leaves this long before the first step is down
const SPIKE_FOOT_TURN = 0.6; // radians: both feet plant turned toward the hitting side
const SPIKE_HEELS_UP = { from: -0.08, height: 0.1, toeDown: 0.75 };
const DROP_RATE = 20;        // per second: a foot caught in the air when the stride begins comes down

// The feet in the air, measured from the body, in seconds from takeoff: trailing, heels kicked up
// behind, then reaching down for the sand. `hit` is the hitting side.
type AirName = 'hitHeight' | 'hitAhead' | 'otherHeight' | 'otherAhead' | 'sideways' | 'toeDown';
const SPIKE_AIR: readonly Keyframe<AirName>[] = [
  { at: 0, hitHeight: 0.14, hitAhead: -0.1, otherHeight: 0.14, otherAhead: 0.02, sideways: 0.16, toeDown: 0.9 },
  { at: 0.3, hitHeight: 0.44, hitAhead: -0.42, otherHeight: 0.3, otherAhead: -0.3, sideways: 0.13, toeDown: 1.35 },
  { at: 0.42, hitHeight: 0.38, hitAhead: -0.36, otherHeight: 0.24, otherAhead: -0.2, sideways: 0.14, toeDown: 1.2 },
  { at: 0.62, hitHeight: 0.12, hitAhead: 0.02, otherHeight: 0.1, otherAhead: 0.12, sideways: 0.2, toeDown: 0.5 },
  { at: 0.75, hitHeight: 0.07, hitAhead: -0.08, otherHeight: 0.07, otherAhead: 0.08, sideways: 0.23, toeDown: 0.1 },
];
/** The usual jump, for the poses above. */
export const SPIKE_JUMP: JumpShape = { airSeconds: 0.756, kick: 1, keys: SPIKE_AIR };
/**
 * A jump serve, on the same clock: the heels go far back while the back arches, and as the arm comes through the legs
 * swing out in front, one a little ahead of the other, before they reach down for the sand.
 */
export const SERVE_AIR: readonly Keyframe<AirName>[] = [
  { at: 0, hitHeight: 0.14, hitAhead: -0.1, otherHeight: 0.14, otherAhead: 0.02, sideways: 0.16, toeDown: 0.9 },
  { at: 0.18, hitHeight: 0.46, hitAhead: -0.44, otherHeight: 0.24, otherAhead: -0.26, sideways: 0.15, toeDown: 1.3 },
  { at: 0.33, hitHeight: 0.62, hitAhead: -0.56, otherHeight: 0.38, otherAhead: -0.46, sideways: 0.16, toeDown: 1.5 },
  { at: 0.46, hitHeight: 0.32, hitAhead: -0.2, otherHeight: 0.2, otherAhead: 0, sideways: 0.17, toeDown: 1 },
  { at: 0.58, hitHeight: 0.13, hitAhead: 0.26, otherHeight: 0.13, otherAhead: 0.4, sideways: 0.18, toeDown: 0.35 },
  { at: 0.75, hitHeight: 0.07, hitAhead: 0.02, otherHeight: 0.07, otherAhead: 0.16, sideways: 0.23, toeDown: 0 },
];
const LEAVE_SAND_SECONDS = 0.12; // the feet ease from where they took off into the poses above

// The jump of a block: the legs hang down, knees a little bent in the middle, toes pointing.
const BLOCK_AIR = { lift: 0.12, behind: 0.14, toeDown: 0.9, sideways: 0.17 };

interface Step {
  from: THREE.Vector3;
  fromYaw: number;
  fromToeDown: number;
  elapsed: number;
}

interface Foot {
  world: THREE.Vector3;   // ankle position in the world
  yaw: number;
  toeDown: number;
  runVelocity: THREE.Vector3; // how fast it moved in the last frame of running, fading once a spike's last strides begin
  catchUp: THREE.Vector3; // leftover offset from before the run started, fading to zero
  step: Step | null;      // the step being taken, while standing or spiking
  stride: Stride | null;  // the planned spike stride `step` belongs to
}

/** One planned step of the approach. Times are from takeoff, the place from the takeoff point. */
interface Stride {
  from: number;
  to: number;
  lift: number;
  place: THREE.Vector3;
  turn: number; // radians from where the body faces
}

/** How a jump differs from a full spike: shorter, and with the feet kicked up less (`kick` 0 = the legs just hang). */
export interface JumpShape {
  airSeconds: number;
  kick: number;
  keys: readonly Keyframe<AirName>[];
}

interface SpikeFootwork {
  jump: JumpShape;
  sinceTakeoff: number; // seconds; negative = still approaching
  groundSeconds: number;
  firstStep: { at: number; position: THREE.Vector3 }; // where the body is when the first step ends, seconds from the start
  takeoff: THREE.Vector3;
  netYaw: number;
}

export interface FootworkInput {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  bodyYaw: number;  // where the player faces
  hipYaw: number;   // where the hips point, turned partly into the run
  leadFoot: number; // LEFT or RIGHT: the one in front when standing
  crouch: number;   // 0 = normal stance, 1 = as wide and low as it gets
  stance: Stance;
  spike: SpikeFootwork | null;
  blockJump: { progress: number; sinceTakeoff: number } | null; // progress 0 = takeoff, 1 = landing
}

/** How the feet stand: how far one is ahead of center and the other behind, and how long a step takes. */
export interface Stance {
  stagger: number;
  stepSeconds: number;
}

export const USUAL_STANCE: Stance = { stagger: 0.08, stepSeconds: 0.16 };

// Reused every frame.
const home = new THREE.Vector3();
const runPosition = new THREE.Vector3();

/**
 * Decides where both feet go. While running they follow a cycle driven by distance covered, so a foot
 * on the sand stays put instead of skating. While standing, each foot stays planted until the body
 * has moved or turned too far from it, then takes a step.
 */
export class Footwork {
  /** Position in the run cycle, 0 to 1. The left foot lands at 0 and the right foot at 0.5. */
  cycle = 0;
  isRunning = false;

  private readonly feet: [Foot, Foot] = [createFoot(), createFoot()];
  private isPlaced = false;
  private isSpiking = false; // in the approach or the jump of a spike
  private isInAir = false;
  private isBlocking = false; // in the jump of a block
  private strides: [Stride[], Stride[]] = [[], []]; // per foot, in order
  private readonly takeoff = new THREE.Vector3(); // the one they were planned for

  update(input: FootworkInput, deltaSeconds: number): void {
    if (!this.isPlaced || this.feet[LEFT].world.distanceTo(input.position) > MOVED_AWAY) {
      this.isPlaced = true;
      this.isRunning = false;
      this.isSpiking = false;
      this.isBlocking = false;
      for (const index of [LEFT, RIGHT]) {
        this.feet[index] = createFoot();
        this.feet[index].yaw = standingYaw(index, input);
        standingPosition(index, input, this.feet[index].world);
      }
    }

    if (input.spike) {
      this.spike(input, input.spike, deltaSeconds);
      return;
    }
    if (input.blockJump) {
      this.blockJump(input, input.blockJump);
      return;
    }
    if (this.isSpiking || this.isBlocking) {
      this.isSpiking = false;
      this.isBlocking = false;
      for (const foot of this.feet) foot.step = null;
      this.stopRunning(input); // landed: a foot that is not quite down yet steps down
    }

    const speed = Math.hypot(input.velocity.x, input.velocity.z);
    if (!this.isRunning && speed > START_RUNNING_SPEED) this.startRunning(input, speed);
    else if (this.isRunning && speed < STOP_RUNNING_SPEED) this.stopRunning(input);

    if (this.isRunning) this.run(input, speed, deltaSeconds);
    else this.stand(input, deltaSeconds);
  }

  /** Copies the feet into a pose, measured from the player's position. */
  writeTo(out: [FootPose, FootPose], position: THREE.Vector3): void {
    for (const index of [LEFT, RIGHT]) {
      const foot = this.feet[index];
      out[index].ankle.subVectors(foot.world, position);
      out[index].yaw = foot.yaw;
      out[index].toeDown = foot.toeDown;
    }
  }

  private startRunning(input: FootworkInput, speed: number): void {
    this.isRunning = true;

    // Begin with the trailing foot pushing off, so the first stride opens up naturally.
    const along = (foot: Foot): number => foot.world.x * input.velocity.x + foot.world.z * input.velocity.z;
    const isLeftBehind = along(this.feet[LEFT]) < along(this.feet[RIGHT]);
    const pushOff = groundShare(speed) * 0.9;
    this.cycle = isLeftBehind ? pushOff : (pushOff + 0.5) % 1;

    for (const index of [LEFT, RIGHT]) {
      const foot = this.feet[index];
      foot.step = null;
      placeRunningFoot(index, this.cycle, speed, input, runPosition);
      foot.catchUp.subVectors(foot.world, runPosition);
    }
  }

  private stopRunning(input: FootworkInput): void {
    this.isRunning = false;
    for (const foot of this.feet) {
      // A foot in the air has to come down somewhere, so it steps. One on the sand stays where it is.
      if (foot.world.y - input.position.y > ANKLE_HEIGHT + 0.01) startStep(foot);
    }
  }

  private run(input: FootworkInput, speed: number, deltaSeconds: number): void {
    this.cycle = (this.cycle + (speed * deltaSeconds) / blendBySpeed(CYCLE_LENGTH, speed)) % 1;

    const fade = Math.exp(-CATCH_UP_RATE * deltaSeconds);
    for (const index of [LEFT, RIGHT]) {
      const foot = this.feet[index];
      foot.runVelocity.copy(foot.world);
      foot.toeDown = placeRunningFoot(index, this.cycle, speed, input, foot.world);
      foot.catchUp.multiplyScalar(fade);
      foot.world.add(foot.catchUp);
      foot.world.y = Math.max(foot.world.y, input.position.y + ANKLE_HEIGHT);
      foot.runVelocity.subVectors(foot.world, foot.runVelocity).divideScalar(deltaSeconds);
      foot.yaw += wrapAngle(input.hipYaw - foot.yaw) * (1 - fade);
    }
  }

  /** The three steps and the jump of a spike. The lead foot is the one opposite the hitting arm. */
  private spike(input: FootworkInput, spike: SpikeFootwork, deltaSeconds: number): void {
    const time = spike.sinceTakeoff;
    if (!this.isSpiking) {
      this.isSpiking = true;
      this.isInAir = false;
      const wasRunning = this.isRunning;
      this.isRunning = false;
      this.strides = planStrides(input, spike);
      this.takeoff.copy(spike.takeoff);
      for (const foot of this.feet) {
        foot.step = null;
        foot.stride = null;
        if (!wasRunning) foot.runVelocity.set(0, 0, 0);
      }
    }
    if (!this.isInAir && this.takeoff.distanceToSquared(spike.takeoff) > 1e-6) this.moveTakeoff(spike.takeoff, time);
    if (time >= 0 && !this.isInAir) {
      this.isInAir = true;
      for (const foot of this.feet) foot.step = startFrom(foot, spike.takeoff);
    }

    for (const index of [LEFT, RIGHT]) {
      const foot = this.feet[index];
      const isHitSide = index !== input.leadFoot;

      if (this.isInAir) {
        placeAirborneFoot(index, foot, foot.step!, isHitSide, time, input, spike.jump);
        continue;
      }
      const stride = this.strides[index].filter(({ from }) => from <= time).pop();
      if (!stride) {
        // A foot caught in mid swing finishes it: it slows down and lands a little further on.
        const fade = Math.exp(-DROP_RATE * deltaSeconds);
        foot.world.addScaledVector(foot.runVelocity.setY(0), (1 - fade) / DROP_RATE);
        foot.runVelocity.multiplyScalar(fade);
        foot.world.y = ANKLE_HEIGHT + (foot.world.y - ANKLE_HEIGHT) * fade;
        foot.toeDown *= fade;
        continue;
      }
      if (foot.stride !== stride || !foot.step) {
        foot.stride = stride;
        foot.step = startFrom(foot, spike.takeoff);
      }
      placeStridingFoot(foot, foot.step, stride, time, input, spike.takeoff);
    }
  }

  /** The player jumps earlier than planned: a planted foot stays where it is, the others head for the new place. */
  private moveTakeoff(takeoff: THREE.Vector3, time: number): void {
    for (const index of [LEFT, RIGHT]) {
      const foot = this.feet[index];
      const stride = this.strides[index].filter(({ from }) => from <= time).pop();
      if (!stride) continue;
      const isPlanted = time >= stride.to;
      const place = isPlanted ? foot.world.clone().sub(takeoff).setY(ANKLE_HEIGHT) : stride.place;
      const next: Stride = { ...stride, place, from: isPlanted ? stride.from : time };
      this.strides[index] = this.strides[index].map((each) => (each === stride ? next : each));
      foot.stride = next;
      foot.step = startFrom(foot, takeoff);
    }
    this.takeoff.copy(takeoff);
  }

  /** Straight up from wherever the feet stood, and back down into the usual stance. */
  private blockJump(input: FootworkInput, { progress, sinceTakeoff }: NonNullable<FootworkInput['blockJump']>): void {
    if (!this.isBlocking) {
      this.isBlocking = true;
      this.isRunning = false;
      home.copy(input.position).setY(0);
      for (const foot of this.feet) foot.step = startFrom(foot, home);
    }
    const bend = Math.sin(Math.PI * Math.min(progress, 1));
    const eased = THREE.MathUtils.smoothstep(sinceTakeoff, 0, LEAVE_SAND_SECONDS);
    for (const index of [LEFT, RIGHT]) {
      const foot = this.feet[index];
      const step = foot.step!;
      bodyOffset(input.bodyYaw, SIDES[index] * BLOCK_AIR.sideways, ANKLE_HEIGHT + BLOCK_AIR.lift * bend, -BLOCK_AIR.behind * bend, home);
      foot.world.lerpVectors(step.from, home, eased).add(input.position);
      foot.yaw = step.fromYaw + wrapAngle(standingYaw(index, input) - step.fromYaw) * eased;
      foot.toeDown = THREE.MathUtils.lerp(step.fromToeDown, BLOCK_AIR.toeDown * bend, eased);
    }
  }

  private stand(input: FootworkInput, deltaSeconds: number): void {
    // Step with whichever foot is most out of place, one at a time.
    if (!this.feet[LEFT].step && !this.feet[RIGHT].step) {
      const errors = [LEFT, RIGHT].map((index) => {
        const foot = this.feet[index];
        const distance = standingPosition(index, input, home).distanceTo(foot.world);
        const twist = Math.abs(wrapAngle(standingYaw(index, input) - foot.yaw));
        return Math.max(distance / STEP_WHEN_OFF_BY, twist / STEP_WHEN_TWISTED_BY);
      });
      const worst = errors[LEFT] >= errors[RIGHT] ? LEFT : RIGHT;
      if (errors[worst] > 1) startStep(this.feet[worst]);
    }

    for (const index of [LEFT, RIGHT]) {
      const foot = this.feet[index];
      const { step } = foot;
      if (!step) continue;

      step.elapsed += deltaSeconds;
      const progress = Math.min(step.elapsed / input.stance.stepSeconds, 1);
      const eased = THREE.MathUtils.smoothstep(progress, 0, 1);
      standingPosition(index, input, home); // keeps aiming at the right spot if the body moves
      foot.world.lerpVectors(step.from, home, eased);
      foot.world.y += Math.sin(Math.PI * progress) * STEP_LIFT;
      foot.yaw = step.fromYaw + wrapAngle(standingYaw(index, input) - step.fromYaw) * eased;
      foot.toeDown = step.fromToeDown * (1 - eased);
      if (progress === 1) foot.step = null;
    }
  }
}

function createFoot(): Foot {
  return { world: new THREE.Vector3(), yaw: 0, toeDown: 0, runVelocity: new THREE.Vector3(), catchUp: new THREE.Vector3(), step: null, stride: null };
}

function startStep(foot: Foot): void {
  foot.step = { from: foot.world.clone(), fromYaw: foot.yaw, fromToeDown: foot.toeDown, elapsed: 0 };
}

/** Remembers where a foot starts from, measured from `origin`. */
function startFrom(foot: Foot, origin: THREE.Vector3): Step {
  return { from: foot.world.clone().sub(origin), fromYaw: foot.yaw, fromToeDown: foot.toeDown, elapsed: 0 };
}

/** Plans the approach: the lead foot steps first and last, the hitting side's foot gathers in between. */
function planStrides({ bodyYaw, leadFoot }: FootworkInput, spike: SpikeFootwork): [Stride[], Stride[]] {
  const hitFoot = leadFoot === LEFT ? RIGHT : LEFT;
  const turn = SIDES[leadFoot] * SPIKE_FOOT_TURN; // toward the hitting side
  // The body only turns to the net during the approach, so plant relative to the net, not to its yaw now.
  const plant = (foot: number, shape: { ahead: number; sideways: number }): THREE.Vector3 => {
    const place = new THREE.Vector3();
    bodyOffset(spike.netYaw, SIDES[foot] * shape.sideways, ANKLE_HEIGHT, shape.ahead, place);
    return place;
  };

  const firstTo = spike.firstStep.at - spike.groundSeconds;
  const toTakeoff = new THREE.Vector3().subVectors(spike.takeoff, spike.firstStep.position);
  const travelYaw = toTakeoff.lengthSq() > 0.01 ? yawToward(toTakeoff.x, toTakeoff.z) : bodyYaw;
  const firstPlace = new THREE.Vector3();
  bodyOffset(travelYaw, SIDES[leadFoot] * SPIKE_FIRST.sideways, ANKLE_HEIGHT, SPIKE_FIRST.ahead, firstPlace);
  firstPlace.sub(toTakeoff);

  const first = { from: -spike.groundSeconds, to: firstTo, lift: SPIKE_FIRST.lift, place: firstPlace, turn: 0 };
  const gather = { ...SPIKE_GATHER, from: firstTo - SPIKE_SWAP, place: plant(hitFoot, SPIKE_GATHER), turn };
  const close = { ...SPIKE_CLOSE, from: Math.max(SPIKE_CLOSE.from, firstTo + 0.02), place: plant(leadFoot, SPIKE_CLOSE), turn };
  return leadFoot === LEFT ? [[first, close], [gather]] : [[gather], [first, close]];
}

/** Steps to the foot's planting place. Once both are down the heels come up for the push. */
function placeStridingFoot(
  foot: Foot,
  step: Step,
  stride: Stride,
  time: number,
  input: FootworkInput,
  takeoff: THREE.Vector3,
): void {
  const progress = THREE.MathUtils.clamp((time - stride.from) / (stride.to - stride.from), 0, 1);
  const eased = THREE.MathUtils.smoothstep(progress, 0, 1);
  const heelUp = THREE.MathUtils.smoothstep(time, SPIKE_HEELS_UP.from, 0);
  foot.world.lerpVectors(step.from, stride.place, eased).add(takeoff);
  foot.world.y += Math.sin(Math.PI * progress) * stride.lift + SPIKE_HEELS_UP.height * heelUp;

  const plantYaw = input.bodyYaw + stride.turn;
  foot.yaw = step.fromYaw + wrapAngle(plantYaw - step.fromYaw) * eased;
  foot.toeDown = step.fromToeDown * (1 - eased) + SPIKE_HEELS_UP.toeDown * heelUp;
}

function placeAirborneFoot(
  index: number,
  foot: Foot,
  step: Step,
  isHitSide: boolean,
  time: number,
  input: FootworkInput,
  { airSeconds, kick, keys }: JumpShape,
): void {
  const poseTime = (time * SPIKE_JUMP.airSeconds) / airSeconds;
  const read = (name: AirName): number => sampleKeyframes(keys, name, poseTime);
  const height = THREE.MathUtils.lerp(ANKLE_HEIGHT, read(isHitSide ? 'hitHeight' : 'otherHeight'), kick);
  const ahead = read(isHitSide ? 'hitAhead' : 'otherAhead') * kick;
  const eased = THREE.MathUtils.smoothstep(time, 0, LEAVE_SAND_SECONDS);
  bodyOffset(input.bodyYaw, SIDES[index] * read('sideways'), height, ahead, home);
  foot.world.lerpVectors(step.from, home, eased).add(input.position);
  foot.yaw = step.fromYaw + wrapAngle(standingYaw(index, input) - step.fromYaw) * eased;
  foot.toeDown = THREE.MathUtils.lerp(step.fromToeDown, read('toeDown'), eased);
}

/** A place this far to the right of, above and ahead of the body, measured from it. */
function bodyOffset(yaw: number, toTheRight: number, up: number, ahead: number, out: THREE.Vector3): void {
  const forward = forwardOf(yaw);
  const right = forwardOf(yaw - Math.PI / 2);
  out.set(right.x * toTheRight + forward.x * ahead, up, right.z * toTheRight + forward.z * ahead);
}

/** Where a foot rests when standing still. */
function standingPosition(index: number, input: FootworkInput, out: THREE.Vector3): THREE.Vector3 {
  const forward = forwardOf(input.bodyYaw);
  const right = forwardOf(input.bodyYaw - Math.PI / 2);
  const sideways = SIDES[index] * (STAND_HALF_WIDTH + CROUCH_EXTRA_WIDTH * input.crouch);
  const ahead = index === input.leadFoot ? input.stance.stagger : -input.stance.stagger;
  return out.set(
    input.position.x + right.x * sideways + forward.x * ahead,
    input.position.y + ANKLE_HEIGHT,
    input.position.z + right.z * sideways + forward.z * ahead,
  );
}

function standingYaw(index: number, input: FootworkInput): number {
  return input.bodyYaw - SIDES[index] * STAND_TOE_OUT;
}

/** Writes where a running foot is at this point of the cycle and returns how far its toes point down. */
function placeRunningFoot(index: number, cycle: number, speed: number, input: FootworkInput, out: THREE.Vector3): number {
  const onGround = groundShare(speed);
  const stride = blendBySpeed(CYCLE_LENGTH, speed) * onGround; // how far the body passes over a planted foot
  const phase = (cycle + (index === RIGHT ? 0.5 : 0)) % 1;

  let ahead: number; // along the direction of travel, from the body's center
  let height: number;
  let toeDown: number;
  if (phase < onGround) {
    // On the sand: the body moves over the foot, so the foot moves back at exactly the body's speed.
    const progress = phase / onGround;
    ahead = stride * (0.5 - progress);
    const heelUp = THREE.MathUtils.clamp((progress - 0.6) / 0.4, 0, 1);
    height = HEEL_RISE * heelUp;
    toeDown = PUSH_OFF_TOE_DOWN * heelUp;
  } else {
    // In the air: swing forward, heel kicking up early, toes level again for the landing.
    const progress = (phase - onGround) / (1 - onGround);
    ahead = stride * (THREE.MathUtils.smoothstep(progress, 0, 1) - 0.5);
    height = HEEL_RISE * (1 - progress) + Math.sin(Math.PI * progress ** 0.8) * blendBySpeed(FOOT_LIFT, speed);
    toeDown = PUSH_OFF_TOE_DOWN * (1 - progress) * (1 + Math.sin(Math.PI * progress));
  }

  const right = forwardOf(input.hipYaw - Math.PI / 2);
  const sideways = SIDES[index] * RUN_HALF_WIDTH;
  const perSpeed = speed > 1e-6 ? ahead / speed : 0; // velocity times this = `ahead` along the travel direction
  out.set(
    input.position.x + input.velocity.x * perSpeed + right.x * sideways,
    input.position.y + ANKLE_HEIGHT + height,
    input.position.z + input.velocity.z * perSpeed + right.z * sideways,
  );
  return toeDown;
}

/** Part of the run cycle that each foot spends on the sand at this speed. */
export function groundShare(speed: number): number {
  return blendBySpeed(GROUND_SHARE, speed);
}

function blendBySpeed(range: { slow: number; fast: number }, speed: number): number {
  return THREE.MathUtils.lerp(range.slow, range.fast, Math.min(speed / PLAYER_MAX_SPEED, 1));
}
