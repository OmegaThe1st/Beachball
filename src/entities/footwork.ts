import * as THREE from 'three';
import { forwardOf, wrapAngle } from '../gameplay/playerState';
import { PLAYER_MAX_SPEED } from '../world/constants';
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
const STAND_STAGGER = 0.08;       // one foot this far ahead of center, the other this far behind
const CROUCH_EXTRA_WIDTH = 0.16;  // each foot goes this much wider in a full crouch
const STAND_TOE_OUT = 0.2;        // radians
const STEP_SECONDS = 0.16;
const STEP_LIFT = 0.07;
const STEP_WHEN_OFF_BY = 0.13;    // meters from where the foot should be before it steps there
const STEP_WHEN_TWISTED_BY = 0.5; // radians

// Switching between the two. The gap keeps them from flickering back and forth.
const START_RUNNING_SPEED = 0.7;
const STOP_RUNNING_SPEED = 0.5;
const CATCH_UP_RATE = 16; // per second: how fast a foot slides out of its old place into the run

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
  catchUp: THREE.Vector3; // leftover offset from before the run started, fading to zero
  step: Step | null;      // a step being taken while standing
}

export interface FootworkInput {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  bodyYaw: number;  // where the player faces
  hipYaw: number;   // where the hips point, turned partly into the run
  leadFoot: number; // LEFT or RIGHT: the one in front when standing
  crouch: number;   // 0 = normal stance, 1 = as wide and low as it gets
}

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

  update(input: FootworkInput, deltaSeconds: number): void {
    if (!this.isPlaced) {
      this.isPlaced = true;
      for (const index of [LEFT, RIGHT]) {
        this.feet[index].yaw = standingYaw(index, input);
        standingPosition(index, input, this.feet[index].world);
      }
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
      foot.toeDown = placeRunningFoot(index, this.cycle, speed, input, foot.world);
      foot.catchUp.multiplyScalar(fade);
      foot.world.add(foot.catchUp);
      foot.world.y = Math.max(foot.world.y, input.position.y + ANKLE_HEIGHT);
      foot.yaw += wrapAngle(input.hipYaw - foot.yaw) * (1 - fade);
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
      const progress = Math.min(step.elapsed / STEP_SECONDS, 1);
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
  return { world: new THREE.Vector3(), yaw: 0, toeDown: 0, catchUp: new THREE.Vector3(), step: null };
}

function startStep(foot: Foot): void {
  foot.step = { from: foot.world.clone(), fromYaw: foot.yaw, fromToeDown: foot.toeDown, elapsed: 0 };
}

/** Where a foot rests when standing still. */
function standingPosition(index: number, input: FootworkInput, out: THREE.Vector3): THREE.Vector3 {
  const forward = forwardOf(input.bodyYaw);
  const right = forwardOf(input.bodyYaw - Math.PI / 2);
  const sideways = SIDES[index] * (STAND_HALF_WIDTH + CROUCH_EXTRA_WIDTH * input.crouch);
  const ahead = index === input.leadFoot ? STAND_STAGGER : -STAND_STAGGER;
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
