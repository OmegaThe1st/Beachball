import * as THREE from 'three';
import { PlayerState, forwardOf, wrapAngle, yawToward } from '../gameplay/playerState';
import {
  PLAYER_BRAKE_LEAN_PER_ACCELERATION,
  PLAYER_DECELERATION,
  PLAYER_LEAN_DAMPING,
  PLAYER_LEAN_PER_ACCELERATION,
  PLAYER_LEAN_PER_SPEED,
  PLAYER_LEAN_STIFFNESS,
  PLAYER_MAX_LEAN,
  PLAYER_MAX_SPEED,
} from '../world/constants';
import { Footwork, groundShare } from './footwork';
import { LEFT, RIGHT, RigPose, SIDES, STANDING_PELVIS_HEIGHT, createRigPose } from './playerRig';

// Standing ready: knees bent, weight forward, hands in front at waist height.
const READY = { pelvisDrop: 0.13, forwardTilt: 0.3, hand: { x: 0.2, y: -0.34, z: -0.3 } };
const BREATH = { height: 0.008, perSecond: 0.35 };

// Running.
const RUN = {
  pelvisDrop: 0.08,
  forwardTilt: 0.2,
  bob: 0.03,        // meters the hips rise and fall on each step
  hipTwist: 0.14,   // radians the hips follow the legs...
  chestTwist: 0.24, // ...and the shoulders turn against them
  hand: { x: 0.23, y: -0.3, z: -0.06 }, // center of the arm swing
  armSwing: 0.27,   // meters forward and back
  armRise: 0.13,    // the hand comes up as it swings forward
};

const BRAKE_DROP = 0.09;      // the hips sink this much at the hardest stop
const BLEND_RATE = 13;        // per second: how fast the body moves between standing, running and braking
const SWING_RATE = 32;        // per second: arms and hips follow the legs this closely, without snapping when a stride restarts
const HIP_SHIFT = 0.35;       // meters the hips move per radian of lean, so the weight moves with it
const HEAD_TURN_RATE = 12;    // per second
const HEAD_MAX_YAW = 1.2;     // radians away from the body...
const HEAD_GIVE_UP_YAW = 1.9; // ...and if the ball is further around than this, stop looking for it
const HEAD_HEIGHT = 1.6;

// Reused every frame.
const UP = new THREE.Vector3(0, 1, 0);
const axis = new THREE.Vector3();
const tilt = new THREE.Vector3();
const targetLean = new THREE.Vector3();
const turn = new THREE.Quaternion();

/**
 * Turns what a player is doing into a body pose. It works in layers that all fade smoothly, so there
 * is never a cut from one animation to another: footwork, then standing/running/braking, then lean,
 * then the head following the ball.
 */
export class PlayerAnimator {
  readonly pose: RigPose = createRigPose();

  private readonly footwork = new Footwork();
  private runAmount = 0;   // 0 = standing, 1 = full run
  private brakeAmount = 0; // 0 = not slowing down, 1 = stopping hard
  private stride = 0;      // +1 when the left foot is furthest forward, -1 when the right foot is
  private bob = 0;         // meters
  private breathTime = 0;
  private headYaw = 0;     // relative to the body's facing
  private headPitch = 0;

  // Which way the body tips on the ground plane (length = radians), and how fast that is changing.
  private readonly lean = new THREE.Vector3();
  private readonly leanSpeed = new THREE.Vector3();
  private readonly previousVelocity = new THREE.Vector3();

  /** @param lookAt what the head follows, in world space */
  update(state: PlayerState, lookAt: THREE.Vector3, deltaSeconds: number): void {
    if (deltaSeconds <= 0) return;
    const { pose } = this;
    const { velocity, yaw } = state;
    const speed = Math.hypot(velocity.x, velocity.z);

    const braking = this.updateLean(velocity, speed, deltaSeconds);

    // Hips turn partly into the run. sin(2a) is 0 when running straight forward, sideways or backward,
    // and also turns the right way for a diagonal backpedal.
    const travelAngle = speed > 1e-3 ? wrapAngle(yawToward(velocity.x, velocity.z) - yaw) : 0;
    const hipYaw = yaw + 0.5 * Math.sin(2 * travelAngle) * this.runAmount;

    const leadFoot = state.handedness === 'right' ? LEFT : RIGHT; // opposite the hitting arm
    this.footwork.update({ position: state.position, velocity, bodyYaw: yaw, hipYaw, leadFoot }, deltaSeconds);
    this.footwork.writeTo(pose.feet, state.position);

    const blend = 1 - Math.exp(-BLEND_RATE * deltaSeconds);
    const wantedRun = this.footwork.isRunning ? Math.min(speed / PLAYER_MAX_SPEED, 1) : 0;
    this.runAmount += (wantedRun - this.runAmount) * blend;
    this.brakeAmount += (braking - this.brakeAmount) * blend;
    this.breathTime += deltaSeconds;
    const run = this.runAmount;

    const follow = 1 - Math.exp(-SWING_RATE * deltaSeconds);
    this.stride += (Math.cos(2 * Math.PI * this.footwork.cycle) * run - this.stride) * follow;
    const { stride } = this;

    // Hips: lowest when a foot is under the body, highest between steps.
    const underBody = groundShare(speed) / 2;
    const wantedBob = -Math.cos(4 * Math.PI * (this.footwork.cycle - underBody)) * RUN.bob * run;
    this.bob += (wantedBob - this.bob) * follow;
    const breath = Math.sin(2 * Math.PI * BREATH.perSecond * this.breathTime) * BREATH.height * (1 - run);
    const drop = THREE.MathUtils.lerp(READY.pelvisDrop, RUN.pelvisDrop, run) + BRAKE_DROP * this.brakeAmount;
    pose.pelvis
      .set(0, STANDING_PELVIS_HEIGHT - drop + this.bob + breath, 0)
      .addScaledVector(this.lean, HIP_SHIFT);
    tilt.copy(this.lean).multiplyScalar(0.5);
    setTiltedYaw(pose.pelvisRotation, tilt, hipYaw - RUN.hipTwist * stride);

    // Chest: the lean, plus a forward tilt in the direction the player faces.
    const forward = forwardOf(yaw);
    const forwardTilt = THREE.MathUtils.lerp(READY.forwardTilt, RUN.forwardTilt, run);
    tilt.set(forward.x, 0, forward.z).multiplyScalar(forwardTilt).add(this.lean);
    setTiltedYaw(pose.chestRotation, tilt, yaw + RUN.chestTwist * stride);

    // Hands: each swings against the foot on its own side.
    for (const index of [LEFT, RIGHT]) {
      const side = SIDES[index];
      const swing = side * stride; // +1 = fully forward
      pose.hands[index].set(
        side * THREE.MathUtils.lerp(READY.hand.x, RUN.hand.x, run),
        THREE.MathUtils.lerp(READY.hand.y, RUN.hand.y, run) + RUN.armRise * swing,
        THREE.MathUtils.lerp(READY.hand.z, RUN.hand.z, run) - RUN.armSwing * swing,
      );
    }

    this.updateHead(state, lookAt, deltaSeconds);
  }

  /**
   * The body leans into speed and acceleration through a spring, so it trails the feet by a moment.
   * That lag reads as weight. Returns how hard the player is slowing down, from 0 to 1.
   */
  private updateLean(velocity: THREE.Vector3, speed: number, deltaSeconds: number): number {
    const acceleration = targetLean.subVectors(velocity, this.previousVelocity).divideScalar(deltaSeconds);
    const isSlowing = speed < this.previousVelocity.length() - 1e-6;
    const braking = isSlowing ? Math.min(acceleration.length() / PLAYER_DECELERATION, 1) : 0;
    this.previousVelocity.copy(velocity);

    targetLean
      .multiplyScalar(isSlowing ? PLAYER_BRAKE_LEAN_PER_ACCELERATION : PLAYER_LEAN_PER_ACCELERATION)
      .addScaledVector(velocity, PLAYER_LEAN_PER_SPEED)
      .clampLength(0, PLAYER_MAX_LEAN);

    const pull = PLAYER_LEAN_STIFFNESS * PLAYER_LEAN_STIFFNESS;
    const drag = 2 * PLAYER_LEAN_DAMPING * PLAYER_LEAN_STIFFNESS;
    // Small slices keep the spring stable on slow frames.
    const slices = Math.ceil(deltaSeconds / (1 / 60));
    const dt = deltaSeconds / slices;
    for (let i = 0; i < slices; i++) {
      this.leanSpeed.addScaledVector(targetLean, pull * dt);
      this.leanSpeed.addScaledVector(this.lean, -pull * dt);
      this.leanSpeed.divideScalar(1 + drag * dt);
      this.lean.addScaledVector(this.leanSpeed, dt);
    }
    return braking;
  }

  /** The head follows the ball, up and down too, as far as the neck allows. */
  private updateHead(state: PlayerState, lookAt: THREE.Vector3, deltaSeconds: number): void {
    const dx = lookAt.x - state.position.x;
    const dy = lookAt.y - (state.position.y + HEAD_HEIGHT);
    const dz = lookAt.z - state.position.z;

    let wantedYaw = wrapAngle(yawToward(dx, dz) - state.yaw);
    let wantedPitch = Math.atan2(dy, Math.max(Math.hypot(dx, dz), 0.5));
    if (Math.abs(wantedYaw) > HEAD_GIVE_UP_YAW) {
      wantedYaw = 0;
      wantedPitch = 0;
    }
    const share = 1 - Math.exp(-HEAD_TURN_RATE * deltaSeconds);
    this.headYaw += (THREE.MathUtils.clamp(wantedYaw, -HEAD_MAX_YAW, HEAD_MAX_YAW) - this.headYaw) * share;
    this.headPitch += (THREE.MathUtils.clamp(wantedPitch, -0.5, 0.9) - this.headPitch) * share;

    this.pose.headRotation
      .setFromAxisAngle(UP, state.yaw + this.headYaw)
      .multiply(turn.setFromAxisAngle(axis.set(1, 0, 0), this.headPitch));
  }
}

/** A rotation that faces `yaw`, then tips toward `tiltToward` (its length is the angle in radians). */
function setTiltedYaw(out: THREE.Quaternion, tiltToward: THREE.Vector3, yaw: number): void {
  out.setFromAxisAngle(UP, yaw);
  const angle = tiltToward.length();
  if (angle < 1e-5) return;
  axis.crossVectors(UP, tiltToward).divideScalar(angle); // horizontal, at right angles to the tilt
  out.premultiply(turn.setFromAxisAngle(axis, angle));
}
