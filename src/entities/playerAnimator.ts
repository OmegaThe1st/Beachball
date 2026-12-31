import * as THREE from 'three';
import { Celebration, ContactEvent, PlayerState, forwardOf, sideSign, wrapAngle, yawToNet, yawToward } from '../gameplay/playerState';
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
import { CELEBRATION, SERVE as SERVE_ACTION } from '../gameplay/actionConfig';
import { divePlatformAt } from '../gameplay/dive';
import { secondsSinceServeJump, serveAirSeconds } from '../gameplay/serve';
import { AIR_SECONDS, aimOf, secondsSinceTakeoff } from '../gameplay/spike';
import { airSeconds, loadPower } from '../gameplay/block';
import { Footwork, FootworkInput, SERVE_AIR, SPIKE_JUMP, Stance, USUAL_STANCE, groundShare } from './footwork';
import { Keyframe, sampleKeyframes } from './keyframes';
import { ShowcaseFrame } from './showcaseIdle';
import { LEFT, RIGHT, RigPose, SIDES, STANDING_PELVIS_HEIGHT, createRigPose, toHandSpace } from './playerRig';

// Standing ready: knees bent, weight forward, hands in front at waist height.
const READY = { pelvisDrop: 0.13, forwardTilt: 0.3, hand: { x: 0.2, y: -0.34, z: -0.3 } };
const BREATH = { height: 0.008, perSecond: 0.35 };

// Both hands on the dead ball: picking it up, holding it, throwing it and catching it. The body follows from how
// low the hands are: down on the sand it folds over the knees, and it straightens as they come up.
const HOLD = {
  hand: { x: 0.14, y: -0.02, z: 0.03 }, // from the ball's center
  reach: 0.62,                 // no further out from the feet than this...
  height: { from: 0.14, to: 1.85 }, // ...and no lower or higher
  straightAt: 1,               // the hands are this high or higher
  drop: { high: 0.07, low: 0.5 },
  tilt: { high: 0.08, low: 1.05 },
  inRate: 12,
  outRate: 6,
  followRise: 1.2,             // meters per second the hands go on rising after the throw
};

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

// Receiving: hips low, chest over the knees, forearms together as a platform.
const RECEIVE = {
  pelvisDrop: 0.34,
  forwardTilt: 0.6,
  hand: { x: 0.035, y: -0.21, z: -0.46 },
  inRate: 26,          // per second: the platform snaps out...
  outRate: 9,          // ...and relaxes more slowly
  maxReach: 1.35,      // meters the hands can go from their usual place to meet the ball
  leanPerReach: 0.45,  // radians the chest tips toward an off-center ball, per meter
  shiftPerReach: 0.4,  // meters the hips follow it, per meter
  // A ball further off than `from` is met with a lunge: the near foot goes out and the hips sink, per meter beyond that.
  lunge: { from: 0.45, step: 0.75, drop: 0.14 },
  liftHips: 0.13,      // after contact the legs push up...
  liftHands: 0.2,      // ...and the arms follow through
  liftRate: 35,        // per second, going up
  liftFade: 6,         // per second, coming back down
};

// Setting: hands above the forehead, shaped around the ball. They sink with it and push it out again.
const SET = {
  usualForward: 0.34,  // where the ball normally comes, in front of the player
  forwardTilt: 0.02,   // chest upright
  hand: { x: 0.13, y: -0.07, z: 0.09 }, // each hand from the ball's center: beside, under and behind it
  inRate: 9,           // per second: the hands come up in good time...
  contactRate: 45,     // ...close around the ball at first touch...
  outRate: 7,          // ...and come down lazily
  handRate: 28,        // per second: how closely raised hands follow where the ball will arrive
  maxReach: 0.65,      // meters sideways
  shiftPerReach: 0.35, // meters the hips go toward an off-center ball, per meter
  leanPerReach: 0.3,   // radians the chest tips toward it, per meter
  pelvisDrop: { ready: 0.12, sink: 0.2, push: 0.01 }, // the knees give with the ball, then drive it out
  pushAfter: 0.09,     // seconds into the contact: the legs start the push, ahead of the arms
  dropRate: 18,
  followThrough: 0.22, // seconds the arms stay up after the ball has gone...
  followRise: 0.12,    // ...rising this much further
};

// Spiking, in seconds from takeoff (the top of the jump is at 0.38 and the landing at 0.76). The arms
// drift forward in the slow first step and sweep far back in the gathering stride. That loaded pose is
// held for a moment, then everything fires at once: the arms whip through as the legs drive up. Then the body arches with the
// hitting elbow high and the other arm pointing at the ball. Hands are measured like READY's, with
// positive x = outward. `twist` turns the chest toward the hitting side.
type SpikeName =
  | 'drop' | 'tilt' | 'twist' | 'hipsForward' | 'elbowUp'
  | 'hitX' | 'hitY' | 'hitZ' | 'otherX' | 'otherY' | 'otherZ';
const SPIKE_KEYS: readonly Keyframe<SpikeName>[] = [
  { at: -0.6, drop: 0.12, tilt: 0.26, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.22, hitY: -0.38, hitZ: -0.2, otherX: 0.22, otherY: -0.38, otherZ: -0.2 },
  { at: -0.42, drop: 0.14, tilt: 0.36, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.22, hitY: -0.26, hitZ: -0.4, otherX: 0.22, otherY: -0.26, otherZ: -0.4 },
  { at: -0.22, drop: 0.32, tilt: 0.6, twist: 0.2, hipsForward: 0, elbowUp: 0, hitX: 0.3, hitY: -0.14, hitZ: 0.5, otherX: 0.3, otherY: -0.14, otherZ: 0.5 },
  { at: -0.15, drop: 0.39, tilt: 0.56, twist: 0.3, hipsForward: 0, elbowUp: 0, hitX: 0.3, hitY: -0.2, hitZ: 0.47, otherX: 0.3, otherY: -0.2, otherZ: 0.47 },
  { at: -0.08, drop: 0.36, tilt: 0.36, twist: 0.3, hipsForward: 0, elbowUp: 0, hitX: 0.27, hitY: -0.5, hitZ: 0.05, otherX: 0.27, otherY: -0.5, otherZ: 0.02 },
  { at: 0, drop: -0.05, tilt: 0.02, twist: 0.3, hipsForward: 0.02, elbowUp: 0, hitX: 0.25, hitY: 0, hitZ: -0.48, otherX: 0.2, otherY: 0.1, otherZ: -0.5 },
  { at: 0.15, drop: -0.04, tilt: -0.12, twist: 0.5, hipsForward: 0.06, elbowUp: 0.7, hitX: 0.34, hitY: 0.26, hitZ: -0.12, otherX: 0.18, otherY: 0.5, otherZ: -0.2 },
  { at: 0.3, drop: -0.02, tilt: -0.24, twist: 0.65, hipsForward: 0.1, elbowUp: 1, hitX: 0.34, hitY: 0.2, hitZ: 0.16, otherX: 0.17, otherY: 0.5, otherZ: -0.24 },
  { at: 0.42, drop: -0.02, tilt: -0.2, twist: 0.6, hipsForward: 0.09, elbowUp: 1, hitX: 0.34, hitY: 0.2, hitZ: 0.15, otherX: 0.18, otherY: 0.38, otherZ: -0.36 },
  { at: 0.62, drop: 0.02, tilt: 0.14, twist: 0.1, hipsForward: 0, elbowUp: 0.3, hitX: 0.33, hitY: -0.05, hitZ: -0.28, otherX: 0.32, otherY: -0.12, otherZ: -0.3 },
  { at: 0.756, drop: 0.08, tilt: 0.25, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.34, hitY: -0.16, hitZ: -0.32, otherX: 0.34, otherY: -0.16, otherZ: -0.32 },
  { at: 0.83, drop: 0.34, tilt: 0.45, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.33, hitY: -0.32, hitZ: -0.26, otherX: 0.33, otherY: -0.32, otherZ: -0.26 },
];
const SPIKE_FADE_IN_SECONDS = 0.2; // from the start of the approach
const SPIKE_FADE_OUT = { from: AIR_SECONDS + 0.1, to: AIR_SECONDS + 0.34 };
const SPIKE_HIP_TWIST = 0.5; // share of the chest's twist the hips follow
// In the air the shoulders turn toward the aim being held, so a defender can read the shot, but only late.
// A server turns further: nobody else is near, so it has to be seen from the other end of the court.
const AIM_TURN = { yaw: 0.35, serveYaw: 0.6, rate: 6 }; // radians at full turn; per second, how quickly it follows the aim

// Serving, in the same terms, in seconds from the ball leaving the hand. Both arms rise with the toss. Then
// the hitting elbow goes back beside the head while the other arm points at the ball, and the body waits
// there for the swing. The last pose is for a toss that is never hit. While the ball is still in the
// hand, that hand stays under the ball itself.
const SERVE_KEYS: readonly Keyframe<SpikeName>[] = [
  { at: -0.3, drop: 0.08, tilt: 0.12, twist: 0.1, hipsForward: 0, elbowUp: 0, hitX: 0.1, hitY: -0.26, hitZ: -0.38, otherX: 0.1, otherY: -0.4, otherZ: -0.4 },
  { at: -0.14, drop: 0.16, tilt: 0.16, twist: 0.12, hipsForward: 0, elbowUp: 0, hitX: 0.16, hitY: -0.3, hitZ: -0.36, otherX: 0.1, otherY: -0.4, otherZ: -0.4 },
  { at: 0, drop: 0.05, tilt: 0.02, twist: 0.2, hipsForward: 0, elbowUp: 0.1, hitX: 0.24, hitY: -0.04, hitZ: -0.36, otherX: 0.1, otherY: 0.1, otherZ: -0.46 },
  { at: 0.2, drop: 0.04, tilt: -0.06, twist: 0.35, hipsForward: 0.02, elbowUp: 0.5, hitX: 0.32, hitY: 0.16, hitZ: -0.2, otherX: 0.13, otherY: 0.46, otherZ: -0.28 },
  { at: 0.5, drop: 0.07, tilt: -0.12, twist: 0.6, hipsForward: 0.03, elbowUp: 1, hitX: 0.34, hitY: 0.2, hitZ: 0.12, otherX: 0.14, otherY: 0.5, otherZ: -0.24 },
  { at: 0.85, drop: 0.06, tilt: -0.14, twist: 0.62, hipsForward: 0.06, elbowUp: 1, hitX: 0.34, hitY: 0.2, hitZ: 0.14, otherX: 0.16, otherY: 0.38, otherZ: -0.36 },
  { at: 1.25, drop: 0.1, tilt: 0.16, twist: 0.1, hipsForward: 0, elbowUp: 0, hitX: 0.24, hitY: -0.3, hitZ: -0.28, otherX: 0.24, otherY: -0.3, otherZ: -0.28 },
];
// The jump float, in seconds from takeoff. The ball leaves the hand at -0.44, early in the run. The hitting arm goes
// back high beside the head, without the deep swing of a spike, because the hop off the sand is small and the hand only
// has to punch through the ball. The knees take the landing deep.
const SERVE_JUMP_KEYS: readonly Keyframe<SpikeName>[] = [
  { at: -0.74, drop: 0.1, tilt: 0.14, twist: 0.05, hipsForward: 0, elbowUp: 0, hitX: 0.12, hitY: -0.28, hitZ: -0.38, otherX: 0.1, otherY: -0.4, otherZ: -0.4 },
  { at: -0.58, drop: 0.16, tilt: 0.2, twist: 0.08, hipsForward: 0, elbowUp: 0, hitX: 0.18, hitY: -0.26, hitZ: -0.34, otherX: 0.1, otherY: -0.3, otherZ: -0.42 },
  { at: -0.44, drop: 0.14, tilt: 0.14, twist: 0.12, hipsForward: 0, elbowUp: 0.1, hitX: 0.26, hitY: -0.14, hitZ: -0.24, otherX: 0.1, otherY: 0.1, otherZ: -0.46 },
  { at: -0.2, drop: 0.26, tilt: 0.24, twist: 0.25, hipsForward: 0, elbowUp: 0.4, hitX: 0.33, hitY: 0.02, hitZ: -0.02, otherX: 0.13, otherY: 0.3, otherZ: -0.38 },
  { at: -0.1, drop: 0.3, tilt: 0.2, twist: 0.35, hipsForward: 0, elbowUp: 0.6, hitX: 0.34, hitY: 0.08, hitZ: 0.04, otherX: 0.14, otherY: 0.38, otherZ: -0.34 },
  { at: 0, drop: -0.03, tilt: 0.02, twist: 0.45, hipsForward: 0.02, elbowUp: 0.9, hitX: 0.34, hitY: 0.18, hitZ: 0.08, otherX: 0.15, otherY: 0.48, otherZ: -0.26 },
  { at: 0.14, drop: -0.03, tilt: -0.18, twist: 0.55, hipsForward: 0.09, elbowUp: 1, hitX: 0.34, hitY: 0.2, hitZ: 0.13, otherX: 0.16, otherY: 0.48, otherZ: -0.26 },
  { at: 0.3, drop: -0.01, tilt: -0.18, twist: 0.5, hipsForward: 0.09, elbowUp: 0.9, hitX: 0.34, hitY: 0.16, hitZ: 0.08, otherX: 0.2, otherY: 0.24, otherZ: -0.34 },
  { at: 0.44, drop: 0.03, tilt: 0.14, twist: 0.1, hipsForward: 0, elbowUp: 0.2, hitX: 0.33, hitY: -0.08, hitZ: -0.28, otherX: 0.32, otherY: -0.14, otherZ: -0.3 },
  { at: 0.534, drop: 0.1, tilt: 0.24, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.34, hitY: -0.18, hitZ: -0.32, otherX: 0.34, otherY: -0.18, otherZ: -0.32 },
  { at: 0.63, drop: 0.32, tilt: 0.42, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.33, hitY: -0.32, hitZ: -0.26, otherX: 0.33, otherY: -0.32, otherZ: -0.26 },
];
// The topspin serve, after references/top-spin-serve. Bent low with the ball in the hitting hand, which sends it far up
// in front (it leaves at -0.7). Both arms then sweep straight back at shoulder height with the chest up, and throw the
// body off the sand. In the air the chest opens and the other arm points at the net, with the hitting hand behind the
// ear, the hips in front and the heels behind. Its crouch, around -0.1, is where the body waits for the press.
const TOPSPIN_KEYS: readonly Keyframe<SpikeName>[] = [
  { at: -1, drop: 0.12, tilt: 0.52, twist: -0.06, hipsForward: -0.06, elbowUp: 0, hitX: 0.12, hitY: -0.5, hitZ: -0.26, otherX: 0.04, otherY: -0.42, otherZ: -0.3 },
  { at: -0.9, drop: 0.17, tilt: 0.62, twist: -0.1, hipsForward: -0.08, elbowUp: 0, hitX: 0.12, hitY: -0.5, hitZ: -0.24, otherX: 0.1, otherY: -0.44, otherZ: -0.2 },
  { at: -0.7, drop: 0.06, tilt: 0.24, twist: -0.22, hipsForward: 0, elbowUp: 0, hitX: 0.12, hitY: 0.22, hitZ: -0.52, otherX: 0.26, otherY: -0.4, otherZ: 0.14 },
  { at: -0.58, drop: 0.08, tilt: 0.2, twist: -0.18, hipsForward: 0, elbowUp: 0, hitX: 0.2, hitY: 0.14, hitZ: -0.5, otherX: 0.26, otherY: -0.4, otherZ: 0.06 },
  { at: -0.42, drop: 0.15, tilt: 0.24, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.34, hitY: -0.42, hitZ: 0.02, otherX: 0.32, otherY: -0.42, otherZ: 0.1 },
  { at: -0.25, drop: 0.27, tilt: 0.1, twist: 0.12, hipsForward: 0.02, elbowUp: 0, hitX: 0.29, hitY: -0.06, hitZ: 0.62, otherX: 0.29, otherY: -0.06, otherZ: 0.62 },
  { at: -0.16, drop: 0.36, tilt: 0.24, twist: 0.2, hipsForward: 0, elbowUp: 0, hitX: 0.31, hitY: -0.22, hitZ: 0.54, otherX: 0.31, otherY: -0.22, otherZ: 0.54 },
  { at: -0.08, drop: 0.33, tilt: 0.26, twist: 0.25, hipsForward: 0, elbowUp: 0, hitX: 0.3, hitY: -0.52, hitZ: 0.04, otherX: 0.28, otherY: -0.52, otherZ: 0 },
  { at: 0, drop: -0.05, tilt: 0, twist: 0.32, hipsForward: 0.03, elbowUp: 0.1, hitX: 0.27, hitY: -0.04, hitZ: -0.48, otherX: 0.22, otherY: 0.08, otherZ: -0.52 },
  { at: 0.14, drop: -0.04, tilt: -0.2, twist: 0.6, hipsForward: 0.1, elbowUp: 0.7, hitX: 0.36, hitY: 0.24, hitZ: -0.12, otherX: 0.32, otherY: 0.32, otherZ: -0.5 },
  { at: 0.28, drop: -0.02, tilt: -0.4, twist: 0.88, hipsForward: 0.18, elbowUp: 1, hitX: 0.29, hitY: 0.27, hitZ: 0.17, otherX: 0.44, otherY: 0.12, otherZ: -0.54 },
  { at: 0.42, drop: -0.02, tilt: -0.36, twist: 0.72, hipsForward: 0.16, elbowUp: 1, hitX: 0.29, hitY: 0.28, hitZ: 0.18, otherX: 0.38, otherY: 0, otherZ: -0.5 },
  { at: 0.62, drop: 0.02, tilt: 0.34, twist: 0.05, hipsForward: -0.1, elbowUp: 0.2, hitX: 0.3, hitY: -0.2, hitZ: -0.36, otherX: 0.34, otherY: -0.24, otherZ: -0.3 },
  { at: 0.756, drop: 0.1, tilt: 0.32, twist: 0, hipsForward: -0.06, elbowUp: 0, hitX: 0.4, hitY: -0.14, hitZ: -0.26, otherX: 0.42, otherY: -0.12, otherZ: -0.24 },
  { at: 0.85, drop: 0.36, tilt: 0.46, twist: 0, hipsForward: -0.06, elbowUp: 0, hitX: 0.38, hitY: -0.32, hitZ: -0.18, otherX: 0.4, otherY: -0.3, otherZ: -0.16 },
  { at: 1.02, drop: 0.24, tilt: 0.3, twist: 0, hipsForward: 0, elbowUp: 0, hitX: 0.33, hitY: -0.36, hitZ: -0.2, otherX: 0.33, otherY: -0.36, otherZ: -0.2 },
];
/**
 * How each jump serve looks: its poses, the seconds in the air they were made for, how far the legs swing, and how the
 * body folds through the ball: `hipsBack` in meters, `tilt` in radians on top of the swing's own.
 */
const SERVE_JUMP_LOOKS = {
  jumpFloat: { keys: SERVE_JUMP_KEYS, airSeconds: 0.534, kick: 0.5, fold: { hipsBack: 0.05, tilt: 0.06 } },
  topspin: { keys: TOPSPIN_KEYS, airSeconds: SPIKE_JUMP.airSeconds, kick: 1, fold: { hipsBack: 0.12, tilt: 0.2 } },
} as const;
const NO_FOLD = { hipsBack: 0, tilt: 0 };
const FOLD_SECONDS = { from: -0.05, to: 0.14 }; // around contact
const SPINE_CURVE = 0.35; // share of the chest's tilt the hips take in a jump serve, so that the back bends as a curve
const HOP_KICK = 0.15;
const SERVE_JUMP_FADE_OUT = { from: 0.08, to: 0.42 }; // seconds after the landing
const SPIKE_NAMES = Object.keys(SPIKE_KEYS[0]).filter((name) => name !== 'at') as SpikeName[];
const KEY_SWITCH_RATE = 10; // per second: from the poses of one serve into those of another
const SERVE_FADE_IN_RATE = 12; // per second
const SERVE_FADE_OUT_SECONDS = 0.3;
const SERVE_STANCE: Stance = { stagger: 0.3, stepSeconds: SERVE_ACTION.step.seconds }; // after the step in
const SERVE_HIT_DROP = -0.03;  // at contact the legs are straight...
const SERVE_HEEL = { height: 0.09, toeDown: 0.6 }; // ...and the back foot is on its toes
const SERVE_HAND_UNDER_BALL = 0.18;
const TOSS_REACH_RATE = 22;     // per second: how quickly the hand slows down after a topspin toss
const MAX_TOSS_REACH_SPEED = 6; // m/s
const SERVE_LET_GO_SECONDS = 0.12; // after the release the hand eases away from the ball's path

// The swing, in seconds from contact, on top of the poses above. Until contact the body moves from
// wherever it is into the first pose, with the hand going to the ball itself; then it follows through:
// the arm comes down across the body and the chest folds over it.
type SwingName = Exclude<SpikeName, 'drop' | 'hipsForward'>;
const SWING_KEYS: readonly Keyframe<SwingName>[] = [
  // On the way up, so that the arm goes through the ball at full speed instead of stopping at it.
  { at: -0.06, tilt: 0, twist: 0.1, elbowUp: 0.8, hitX: 0.14, hitY: 0.4, hitZ: 0.14, otherX: 0.18, otherY: 0.12, otherZ: -0.3 },
  { at: 0, tilt: 0.08, twist: -0.15, elbowUp: 0.4, hitX: 0.02, hitY: 0.55, hitZ: -0.12, otherX: 0.2, otherY: -0.05, otherZ: -0.3 },
  { at: 0.07, tilt: 0.24, twist: -0.38, elbowUp: 0.15, hitX: 0, hitY: 0.12, hitZ: -0.52, otherX: 0.22, otherY: -0.24, otherZ: -0.16 },
  { at: 0.2, tilt: 0.34, twist: -0.42, elbowUp: 0, hitX: -0.14, hitY: -0.4, hitZ: -0.3, otherX: 0.28, otherY: -0.3, otherZ: 0 },
];
// The same for the topspin serve: the hitting arm stays long, and the other one goes straight down in front.
const TOPSPIN_SWING_KEYS: readonly Keyframe<SwingName>[] = [
  { at: -0.06, tilt: -0.08, twist: 0.2, elbowUp: 0.8, hitX: 0.16, hitY: 0.42, hitZ: 0.14, otherX: 0.28, otherY: -0.08, otherZ: -0.4 },
  { at: 0, tilt: 0.06, twist: -0.12, elbowUp: 0.4, hitX: 0.02, hitY: 0.55, hitZ: -0.12, otherX: 0.24, otherY: -0.26, otherZ: -0.4 },
  { at: 0.08, tilt: 0.26, twist: -0.4, elbowUp: 0.1, hitX: -0.02, hitY: 0.16, hitZ: -0.54, otherX: 0.24, otherY: -0.46, otherZ: -0.26 },
  { at: 0.22, tilt: 0.36, twist: -0.5, elbowUp: 0, hitX: -0.14, hitY: -0.44, hitZ: -0.32, otherX: 0.3, otherY: -0.48, otherZ: -0.06 },
];
const SWING_HAND = { behind: 0.13, under: 0 }; // where the hand touches the ball, from its center
// The tip, in the same terms. Up to contact it looks like the swing. Then the arm just stays up, almost straight,
// with the fingers under the ball, and is lowered without any follow-through.
const TIP_KEYS: readonly Keyframe<SwingName>[] = [
  { at: 0, tilt: 0.02, twist: 0.05, elbowUp: 0.4, hitX: 0.06, hitY: 0.55, hitZ: -0.14, otherX: 0.24, otherY: 0.02, otherZ: -0.34 },
  { at: 0.14, tilt: 0.05, twist: 0, elbowUp: 0.35, hitX: 0.07, hitY: 0.55, hitZ: -0.26, otherX: 0.28, otherY: -0.06, otherZ: -0.3 },
  { at: 0.3, tilt: 0.12, twist: 0, elbowUp: 0.15, hitX: 0.2, hitY: 0.2, hitZ: -0.42, otherX: 0.32, otherY: -0.12, otherZ: -0.3 },
];
const TIP_HAND = { behind: 0.08, under: 0.14 };
const SWING_HAND_SETTLE_SECONDS = 0.1; // after contact, from the ball's real place into the follow-through
const SWING_FADE_OUT = { from: 0.18, to: 0.38 }; // seconds after contact, into the landing

// Blocking: the hips sink with the power being loaded, so the deepest crouch is the moment to let go. Held too
// long, the body sags back up. In the air the arms go straight up and press over the net.
const BLOCK = {
  drop: { rushed: 0.16, loaded: 0.42, air: -0.04, landing: 0.34 },
  tilt: { load: 0.36, air: 0.14 },
  loadHand: { x: 0.25, y: -0.04, z: -0.28 },
  airHand: { x: 0.15, y: 0.5, z: -0.3 },
  inRate: 16,   // per second, into the blocking pose...
  outRate: 8,   // ...and back out after landing
  armRate: 20,
  dropRate: 22,
  maxShift: 0.35, // meters the hands go sideways toward the ball...
  shiftRate: 18,
  shiftWithin: { from: 4, to: 1 }, // ...once it is this close to the net
};

// Diving, in seconds from the press (see DIVE: the chest lands at 0.36 and the player can move at 0.82). A low
// lunge, the push off one leg into full stretch, the hands catching the sand, the chest sliding through with
// the feet up, then a quick push back to a crouch. Places are measured from the point on the sand under the
// hips: ahead, sideways and height. Until `plant` the hands are the platform and go to the ball.
// `push` is the leg that pushes off, `trail` the one that swings up behind.
type DiveName =
  | 'hips' | 'hipTilt' | 'chestTilt' | 'kneesDown'
  | 'plant' | 'handAhead' | 'handSide' | 'handHeight'
  | 'pushAhead' | 'pushHeight' | 'pushToe' | 'trailAhead' | 'trailHeight' | 'trailToe';
const DIVE_KEYS: readonly Keyframe<DiveName>[] = [
  { at: 0, hips: 0.66, hipTilt: 0.5, chestTilt: 0.95, kneesDown: 0, plant: 0, handAhead: 0.62, handSide: 0.2, handHeight: 0.2, pushAhead: 0.2, pushHeight: 0.07, pushToe: 0, trailAhead: -0.5, trailHeight: 0.2, trailToe: 0.9 },
  { at: 0.07, hips: 0.62, hipTilt: 0.95, chestTilt: 1.15, kneesDown: 0.2, plant: 0, handAhead: 0.62, handSide: 0.2, handHeight: 0.2, pushAhead: -0.3, pushHeight: 0.1, pushToe: 0.7, trailAhead: -0.72, trailHeight: 0.55, trailToe: 1.6 },
  { at: 0.16, hips: 0.56, hipTilt: 1.4, chestTilt: 1.35, kneesDown: 1, plant: 0, handAhead: 0.62, handSide: 0.2, handHeight: 0.15, pushAhead: -0.66, pushHeight: 0.34, pushToe: 1.7, trailAhead: -0.74, trailHeight: 0.92, trailToe: 2.3 },
  { at: 0.27, hips: 0.45, hipTilt: 1.55, chestTilt: 1.48, kneesDown: 1, plant: 0, handAhead: 0.66, handSide: 0.26, handHeight: 0.08, pushAhead: -0.62, pushHeight: 0.6, pushToe: 2.3, trailAhead: -0.66, trailHeight: 0.93, trailToe: 2.5 },
  { at: 0.36, hips: 0.31, hipTilt: 1.62, chestTilt: 1.56, kneesDown: 1, plant: 1, handAhead: 0.62, handSide: 0.34, handHeight: 0.06, pushAhead: -0.56, pushHeight: 0.62, pushToe: 2.5, trailAhead: -0.62, trailHeight: 0.86, trailToe: 2.5 },
  { at: 0.46, hips: 0.19, hipTilt: 1.58, chestTilt: 1.44, kneesDown: 1, plant: 1, handAhead: 0.36, handSide: 0.42, handHeight: 0.06, pushAhead: -0.6, pushHeight: 0.52, pushToe: 2.4, trailAhead: -0.66, trailHeight: 0.62, trailToe: 2.4 },
  { at: 0.6, hips: 0.42, hipTilt: 1.05, chestTilt: 1.15, kneesDown: 0.3, plant: 1, handAhead: 0.52, handSide: 0.32, handHeight: 0.06, pushAhead: -0.12, pushHeight: 0.12, pushToe: 0.5, trailAhead: -0.62, trailHeight: 0.12, trailToe: 1.1 },
  { at: 0.74, hips: 0.64, hipTilt: 0.4, chestTilt: 0.65, kneesDown: 0, plant: 1, handAhead: 0.48, handSide: 0.26, handHeight: 0.62, pushAhead: 0.14, pushHeight: 0.07, pushToe: 0, trailAhead: -0.36, trailHeight: 0.09, trailToe: 0.5 },
];
const DIVE_FADE_IN_SECONDS = 0.09;
const DIVE_FADE_OUT = { from: 0.62, to: 0.94 };
const DIVE_FOOT_SIDE = 0.14;      // meters each foot is off to its own side
const DIVE_HAND_SIDE = 0.04;      // half the gap between the hands in the platform...
const DIVE_HAND_UNDER_BALL = 0.1; // ...which meets the ball from below
const DIVE_REACH_RATE = 26;       // per second

// Celebrating. Hands are measured like READY's, with positive x = outward. Each pose moves on its own rhythm.
const CHEER = {
  inRate: 11,    // per second, once the player stands still
  poseRate: 20,  // per second: how closely the body follows the rhythm
  fist: { seconds: 0.62, up: { x: 0.27, y: 0.46, z: -0.2 }, down: { x: 0.27, y: -0.2, z: -0.2 }, drop: 0.14, tilt: 0.2 },
  armsUp: { seconds: 0.52, hand: { x: 0.24, y: 0.5, z: -0.06 }, hop: 0.2, hopFinal: 0.3, landingDrop: 0.16, toeDown: 0.7 },
  raised: { x: 0.28, y: 0.32, z: -0.04 }, // the hand before the high five
  restHand: { x: 0.24, y: -0.36, z: -0.16 },
  headInHands: { hand: { x: 0.12, y: 0.33, z: -0.08 }, drop: 0.07, tilt: 0.26 },
  handsOnKnees: { ahead: 0.27, side: 0.17, height: 0.56, hipsBack: 0.1, drop: 0.2, tilt: 0.8 },
  lookDown: -0.65, // radians
};

const BRAKE_DROP = 0.09;      // the hips sink this much at the hardest stop
const BLEND_RATE = 13;        // per second: how fast the body moves between standing, running and braking
const SWING_RATE = 32;        // per second: arms and hips follow the legs this closely, without snapping when a stride restarts
const HIP_SHIFT = 0.35;       // meters the hips move per radian of lean, so the weight moves with it
const HEAD_TURN_RATE = 12;    // per second
const HEAD_MAX_YAW = 1.2;     // radians away from the body...
const HEAD_GIVE_UP_YAW = 1.9; // ...and if the ball is further around than this, stop looking for it
const HEAD_HEIGHT = 1.6;
const SHOWCASE_HIP_SHARE = 0.35; // of the start screen's chest turn that the hips follow

// Reused every frame.
const UP = new THREE.Vector3(0, 1, 0);
const axis = new THREE.Vector3();
const tilt = new THREE.Vector3();
const targetLean = new THREE.Vector3();
const chestReach = new THREE.Vector3();
const unturn = new THREE.Quaternion();
const platform = new THREE.Vector3();
const wantedHands = new THREE.Vector3();
const setReach = new THREE.Vector3();
const ballInHands = new THREE.Vector3();
const ballAtHit = new THREE.Vector3();
const turn = new THREE.Quaternion();
const diveRotation = new THREE.Quaternion();
const cheerRotation = new THREE.Quaternion();
const divePlace = new THREE.Vector3();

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
  private receiveAmount = 0; // 0 = not receiving, 1 = platform fully out
  private liftPush = 0;      // jumps to 1 on contact, then fades...
  private liftAmount = 0;    // ...and the body follows it without snapping
  private readonly reach = new THREE.Vector3(); // where the hands go to meet the ball, from their usual place
  private setAmount = 0;     // 0 = not setting, 1 = hands fully overhead
  private setDrop = SET.pelvisDrop.ready;
  private followThrough = 0; // seconds left
  private isGuiding = false;
  private readonly setHands = new THREE.Vector3(); // the point the hands are shaped around, from the feet
  private readonly handLag = new THREE.Vector3();  // how far that was from the ball at first touch; fades out
  private spikeAmount = 0;   // 0 = not spiking, 1 = the poses in SPIKE_KEYS
  private spikeTime = 0;     // seconds since takeoff; keeps running through the landing
  private spikeKeys = SPIKE_KEYS;   // or SERVE_KEYS: a serve is animated as a spike without the jump
  private spikeFadeOut = SPIKE_FADE_OUT;
  private fold = NO_FOLD;    // of a jump serve
  private ballInHand = 0;    // 1 = a server's hand is under the ball, fading once it is let go
  private readonly heldBall = new THREE.Vector3(); // from the feet
  private readonly tossSpeed = new THREE.Vector3(); // of the hand under it, which reaches on after a topspin toss
  private swingProgress = 0; // 0 = arm cocked, 1 = the hand has reached the ball
  private isTip = false;     // the swing is a tip
  private swingKeys = SWING_KEYS; // or TIP_KEYS, or those of the topspin serve
  private tossesWithHitting = 0;  // 0 = a server holds and tosses the ball with the other hand, 1 = with the hitting hand
  /** What is left of the previous poses after a switch to other ones, so that nothing snaps. */
  private readonly keyOffset = new Map<SpikeName, number>();
  private aimTurn = 0;       // radians the shoulders turn toward the held aim, in world x
  private swingSince = 0;    // seconds since it did; negative before
  private readonly swingPoint = new THREE.Vector3();  // where the hand meets the ball, from the feet
  private readonly swingOffset = new THREE.Vector3(); // that place compared with the first pose of the swing
  private blockAmount = 0;   // 0 = not blocking, 1 = fully in the pose
  private blockArms = 0;     // 0 = hands at the shoulders, 1 = over the net
  private blockDrop = 0;
  private blockShift = 0;    // meters the hands are off to the player's right
  private diveAmount = 0;    // 0 = not diving, 1 = the poses in DIVE_KEYS
  private diveTime = 0;      // seconds since it began; keeps running while the player stands up
  private readonly diveReach = new THREE.Vector3(); // where the platform goes to meet the ball, from its usual place
  private holdAmount = 0;    // 0 = not holding the dead ball, 1 = the hands are on it
  private readonly holdPoint = new THREE.Vector3(); // where it is, from the feet
  private cheerAmount = 0;   // 0 = not celebrating, 1 = the poses in CHEER
  private readonly cheer = { drop: 0, tilt: 0, hop: 0, hipsBack: 0, elbowsUp: 0, hands: [new THREE.Vector3(), new THREE.Vector3()] };
  private seenContact: ContactEvent | null = null;
  private breathTime = 0;
  private headYaw = 0;     // relative to the body's facing
  private headPitch = 0;
  /** The start screen's idle, which poses the whole body over everything else, or null in the game. */
  showcase: ShowcaseFrame | null = null;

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
    const newContact = state.lastContact === this.seenContact ? null : state.lastContact;
    this.seenContact = state.lastContact;
    this.updateReceive(state, newContact, deltaSeconds);
    this.updateSet(state, newContact, lookAt, deltaSeconds);
    this.updateSpike(state, lookAt, deltaSeconds);
    this.updateBlock(state, lookAt, deltaSeconds);
    this.updateDive(state, deltaSeconds);
    this.updateHold(state, lookAt, deltaSeconds);
    const hold = this.holdAmount;
    const holdLow = THREE.MathUtils.clamp((HOLD.straightAt - this.holdPoint.y) / (HOLD.straightAt - HOLD.height.from), 0, 1);
    const block = this.blockAmount;
    const receive = this.receiveAmount;
    const set = this.setAmount;
    const spike = this.spikeAmount;
    // The body leads the swing and the arm whips after it.
    const swingLeft = 1 - THREE.MathUtils.smoothstep(this.swingSince, SWING_FADE_OUT.from, SWING_FADE_OUT.to);
    const bodySwing = THREE.MathUtils.smoothstep(this.swingProgress, 0, 1) * swingLeft;
    const armSwing = this.swingProgress ** 2 * (2 - this.swingProgress) * swingLeft; // still moving at contact
    const { swingKeys } = this;
    const swingPose = (name: SwingName): number => sampleKeyframes(swingKeys, name, this.swingSince);
    const isServe = this.spikeKeys === SERVE_KEYS;
    const folded = THREE.MathUtils.smoothstep(this.swingSince, FOLD_SECONDS.from, FOLD_SECONDS.to) * bodySwing;
    const spikePose = (name: SpikeName): number => {
      const pose = sampleKeyframes(this.spikeKeys, name, this.spikeTime) + (this.keyOffset.get(name) ?? 0);
      if (name === 'drop') return isServe ? THREE.MathUtils.lerp(pose, SERVE_HIT_DROP, bodySwing) : pose;
      if (name === 'hipsForward') return pose * (1 - bodySwing) - this.fold.hipsBack * folded;
      if (name === 'tilt') return THREE.MathUtils.lerp(pose, swingPose(name), bodySwing) + this.fold.tilt * folded;
      const isHand = name === 'hitX' || name === 'hitY' || name === 'hitZ' || name === 'elbowUp';
      return THREE.MathUtils.lerp(pose, swingPose(name), isHand ? armSwing : bodySwing);
    };

    // Hips turn partly into the run. sin(2a) is 0 when running straight forward, sideways or backward,
    // and also turns the right way for a diagonal backpedal.
    const travelAngle = speed > 1e-3 ? wrapAngle(yawToward(velocity.x, velocity.z) - yaw) : 0;
    const hipYaw = yaw + 0.5 * Math.sin(2 * travelAngle) * this.runAmount;

    const leadFoot = state.handedness === 'right' ? LEFT : RIGHT; // opposite the hitting arm
    this.footwork.update(
      {
        position: state.position,
        velocity,
        bodyYaw: yaw,
        hipYaw,
        leadFoot,
        crouch: receive,
        stance: state.action.kind === 'serve' && state.action.jump === null && hasSteppedIn(state) ? SERVE_STANCE : USUAL_STANCE,
        spike: runAndJumpOf(state),
        blockJump:
          state.action.kind === 'block' && state.action.phase === 'jump'
            ? { progress: state.action.airTime / airSeconds(state.action), sinceTakeoff: state.action.airTime }
            : null,
      },
      deltaSeconds,
    );
    this.footwork.writeTo(pose.feet, state.position);
    const lunge = this.lunge(pose, yaw, leadFoot) * receive;
    if (isServe) {
      const backFoot = pose.feet[1 - leadFoot];
      backFoot.ankle.y += SERVE_HEEL.height * bodySwing * spike;
      backFoot.toeDown += SERVE_HEEL.toeDown * bodySwing * spike;
    }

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
    const moveDrop = THREE.MathUtils.lerp(READY.pelvisDrop, RUN.pelvisDrop, run) + BRAKE_DROP * this.brakeAmount;
    const receiveDrop = RECEIVE.pelvisDrop + RECEIVE.lunge.drop * lunge - RECEIVE.liftHips * this.liftAmount;
    const handsDrop = THREE.MathUtils.lerp(THREE.MathUtils.lerp(moveDrop, receiveDrop, receive), this.setDrop, set);
    const blockDrop = THREE.MathUtils.lerp(handsDrop, this.blockDrop, block);
    const groundDrop = THREE.MathUtils.lerp(blockDrop, THREE.MathUtils.lerp(HOLD.drop.high, HOLD.drop.low, holdLow), hold);
    const drop = THREE.MathUtils.lerp(groundDrop, spikePose('drop'), spike);
    pose.pelvis
      .set(0, STANDING_PELVIS_HEIGHT - drop + (this.bob + breath) * (1 - spike), 0)
      .addScaledVector(this.lean, HIP_SHIFT);
    pose.pelvis.x += this.reach.x * RECEIVE.shiftPerReach * receive;
    pose.pelvis.z += this.reach.z * RECEIVE.shiftPerReach * receive;
    const forward = forwardOf(yaw);
    const hipsForward = spikePose('hipsForward') * spike;
    pose.pelvis.x += forward.x * hipsForward;
    pose.pelvis.z += forward.z * hipsForward;
    setReach.set(this.setHands.x - forward.x * SET.usualForward, 0, this.setHands.z - forward.z * SET.usualForward);
    pose.pelvis.addScaledVector(setReach, SET.shiftPerReach * set);
    const runTwist = stride * (1 - spike);
    // Negative yaw turns to the right, toward +x.
    const spikeTwist = SIDES[leadFoot] * spikePose('twist') * spike - this.aimTurn;
    tilt.copy(this.lean).multiplyScalar(0.5);
    if (this.fold !== NO_FOLD) {
      const curve = SPINE_CURVE * spikePose('tilt') * spike;
      tilt.x += forward.x * curve;
      tilt.z += forward.z * curve;
    }
    setTiltedYaw(pose.pelvisRotation, tilt, hipYaw - RUN.hipTwist * runTwist + SPIKE_HIP_TWIST * spikeTwist);

    // Chest: the lean, plus a forward tilt in the direction the player faces.
    const moveTilt = THREE.MathUtils.lerp(READY.forwardTilt, RUN.forwardTilt, run);
    const lowTilt = THREE.MathUtils.lerp(moveTilt, RECEIVE.forwardTilt, receive);
    const handsTilt = THREE.MathUtils.lerp(lowTilt, SET.forwardTilt, set);
    const blockTilt = THREE.MathUtils.lerp(BLOCK.tilt.load, BLOCK.tilt.air, this.blockArms);
    const holdTilt = THREE.MathUtils.lerp(HOLD.tilt.high, HOLD.tilt.low, holdLow);
    const groundTilt = THREE.MathUtils.lerp(THREE.MathUtils.lerp(handsTilt, blockTilt, block), holdTilt, hold);
    const forwardTilt = THREE.MathUtils.lerp(groundTilt, spikePose('tilt'), spike);
    tilt.set(forward.x, 0, forward.z).multiplyScalar(forwardTilt).add(this.lean);
    tilt.x += this.reach.x * RECEIVE.leanPerReach * receive;
    tilt.z += this.reach.z * RECEIVE.leanPerReach * receive;
    tilt.addScaledVector(setReach, SET.leanPerReach * set);
    setTiltedYaw(pose.chestRotation, tilt, yaw + RUN.chestTwist * runTwist + spikeTwist);

    this.updateCheer(state, leadFoot, deltaSeconds);
    this.layDown(yaw, leadFoot);

    // Hands: each swings against the foot on its own side. When receiving, both go to the platform;
    // when setting, both go around the ball; when spiking, each has its own job.
    unturn.copy(pose.chestRotation).invert();
    chestReach.copy(this.reach).applyQuaternion(unturn);
    toHandSpace(pose, this.setHands, ballInHands);
    this.aimSwing(SIDES[1 - leadFoot]);
    pose.elbowsForward = set;
    for (const index of [LEFT, RIGHT]) {
      const side = SIDES[index];
      const swing = side * stride; // +1 = fully forward
      pose.hands[index].set(
        side * THREE.MathUtils.lerp(READY.hand.x, RUN.hand.x, run),
        THREE.MathUtils.lerp(READY.hand.y, RUN.hand.y, run) + RUN.armRise * swing,
        THREE.MathUtils.lerp(READY.hand.z, RUN.hand.z, run) - RUN.armSwing * swing,
      );
      platform
        .set(side * RECEIVE.hand.x, RECEIVE.hand.y + RECEIVE.liftHands * this.liftAmount, RECEIVE.hand.z)
        .add(chestReach);
      pose.hands[index].lerp(platform, receive);
      platform.set(side * SET.hand.x, SET.hand.y, SET.hand.z).add(ballInHands);
      pose.hands[index].lerp(platform, set);

      const { loadHand, airHand } = BLOCK;
      platform
        .set(side * loadHand.x, loadHand.y, loadHand.z)
        .lerp(wantedHands.set(side * airHand.x + this.blockShift, airHand.y, airHand.z), this.blockArms);
      pose.hands[index].lerp(platform, block);
      if (hold > 0) {
        toHandSpace(pose, this.holdPoint, platform);
        platform.x += side * HOLD.hand.x;
        platform.y += HOLD.hand.y;
        platform.z += HOLD.hand.z;
        pose.hands[index].lerp(platform, hold);
      }

      const isHitting = index !== leadFoot;
      if (isHitting) {
        platform.set(side * spikePose('hitX'), spikePose('hitY'), spikePose('hitZ'));
        const settled = THREE.MathUtils.smoothstep(this.swingSince, 0, SWING_HAND_SETTLE_SECONDS);
        platform.addScaledVector(this.swingOffset, armSwing * (1 - settled));
        this.takeBall(pose, platform, this.tossesWithHitting);
      } else {
        platform.set(side * spikePose('otherX'), spikePose('otherY'), spikePose('otherZ'));
        this.takeBall(pose, platform, 1 - this.tossesWithHitting);
      }
      pose.hands[index].lerp(platform, spike);
      pose.hands[index].lerp(this.cheer.hands[index], this.cheerAmount);
      if (this.diveAmount > 0) pose.hands[index].lerp(this.diveHand(side, yaw), this.diveAmount);
      pose.elbowsUp[index] = Math.max(isHitting ? spikePose('elbowUp') * spike : 0, this.cheer.elbowsUp * this.cheerAmount);
    }

    this.applyShowcase(yaw);
    this.updateHead(state, lookAt, deltaSeconds);
  }

  /** Moves a server's hand onto the ball it holds. `share` is how much this hand is the one that does. */
  private takeBall(pose: RigPose, hand: THREE.Vector3, share: number): void {
    if (this.ballInHand === 0 || share === 0) return;
    toHandSpace(pose, this.heldBall, ballAtHit);
    hand.lerp(ballAtHit, THREE.MathUtils.smoothstep(this.ballInHand, 0, 1) * share);
  }

  /** The start screen's idle: stance, chest and hands from the frame, the feet stay where the footwork put them. */
  private applyShowcase(yaw: number): void {
    const { pose, showcase: frame } = this;
    if (frame === null) return;
    const breath = Math.sin(2 * Math.PI * BREATH.perSecond * this.breathTime) * BREATH.height;
    pose.pelvis.set(0, STANDING_PELVIS_HEIGHT - frame.drop + breath, 0).add(frame.pelvisShift);
    setTiltedYaw(pose.pelvisRotation, tilt.set(0, 0, 0), yaw + SHOWCASE_HIP_SHARE * frame.twist);
    const forward = forwardOf(yaw);
    tilt.set(forward.x, 0, forward.z).multiplyScalar(frame.tilt);
    setTiltedYaw(pose.chestRotation, tilt, yaw + frame.twist);
    for (const index of [LEFT, RIGHT]) toHandSpace(pose, frame.hands[index], pose.hands[index]);
    pose.elbowsForward = frame.elbowsForward;
    pose.elbowsUp[LEFT] = pose.elbowsUp[RIGHT] = 0;
  }

  /** Puts a foot out toward a ball that is far off-center. Returns how many meters beyond the usual reach it is. */
  private lunge(pose: RigPose, yaw: number, leadFoot: number): number {
    const { reach, receiveAmount } = this;
    const distance = Math.hypot(reach.x, reach.z);
    const beyond = Math.max(distance - RECEIVE.lunge.from, 0);
    if (beyond === 0) return 0;
    // The foot on the ball's side goes. Straight ahead it is the lead foot.
    const forward = forwardOf(yaw);
    const toRight = (reach.z * forward.x - reach.x * forward.z) / distance;
    const bias = SIDES[leadFoot] * 0.3;
    const step = (RECEIVE.lunge.step * beyond * receiveAmount) / distance;
    for (const index of [LEFT, RIGHT]) {
      const share = THREE.MathUtils.smoothstep(SIDES[index] * (toRight + bias), -0.15, 0.15);
      pose.feet[index].ankle.x += reach.x * step * share;
      pose.feet[index].ankle.z += reach.z * step * share;
    }
    return beyond;
  }

  /** Fades the receive pose in and out, and steers the hands toward the ball. */
  private updateReceive(state: PlayerState, newContact: ContactEvent | null, deltaSeconds: number): void {
    const { action } = state;
    const isOut = action.kind === 'receive';
    const rate = isOut ? RECEIVE.inRate : RECEIVE.outRate;
    this.receiveAmount += ((isOut ? 1 : 0) - this.receiveAmount) * (1 - Math.exp(-rate * deltaSeconds));

    if (isOut) {
      targetLean.copy(action.reach).clampLength(0, RECEIVE.maxReach);
      // With the platform still folded away there is nothing to blend from, so go straight there.
      const share = this.receiveAmount < 0.5 ? 1 : 1 - Math.exp(-RECEIVE.inRate * deltaSeconds);
      this.reach.lerp(targetLean, share);
    }

    if (newContact?.kind === 'receive' && action.kind !== 'dive') {
      this.receiveAmount = Math.max(this.receiveAmount, 0.75); // a last-instant press still shows a platform
      this.liftPush = 1;
    }
    this.liftAmount += (this.liftPush - this.liftAmount) * (1 - Math.exp(-RECEIVE.liftRate * deltaSeconds));
    this.liftPush *= Math.exp(-RECEIVE.liftFade * deltaSeconds);
  }

  /** Raises the hands to where the pass will arrive, keeps them on the ball while they guide it, then follows through. */
  private updateSet(
    state: PlayerState,
    newContact: ContactEvent | null,
    ball: THREE.Vector3,
    deltaSeconds: number,
  ): void {
    const { action } = state;
    const wasGuiding = this.isGuiding;
    const guidedFor = action.kind === 'set' && action.phase === 'contact' ? action.elapsed : null;
    this.isGuiding = guidedFor !== null;
    this.followThrough = Math.max(this.followThrough - deltaSeconds, 0);
    let wantedDrop = SET.pelvisDrop.ready;

    if (newContact?.kind === 'set') {
      this.followThrough = SET.followThrough;
      this.setHands.subVectors(newContact.position, state.position);
    }
    if (guidedFor !== null) {
      wantedHands.subVectors(ball, state.position);
      // The hands may be slightly off when the ball arrives. They close that gap instead of jumping.
      if (!wasGuiding) this.handLag.subVectors(this.setHands, wantedHands).multiplyScalar(this.setAmount);
      this.handLag.multiplyScalar(Math.exp(-SET.contactRate * deltaSeconds));
      this.setHands.addVectors(wantedHands, this.handLag);
      wantedDrop = guidedFor < SET.pushAfter ? SET.pelvisDrop.sink : SET.pelvisDrop.push;
    } else if (action.kind === 'set') {
      wantedHands.copy(action.meet).setY(0).clampLength(0, SET.maxReach + SET.usualForward).setY(action.meet.y);
      // With the hands still down there is nothing to blend from, so go straight there.
      const share = this.setAmount < 0.05 ? 1 : 1 - Math.exp(-SET.handRate * deltaSeconds);
      this.setHands.lerp(wantedHands, share);
    } else if (this.followThrough > 0) {
      this.setHands.y += (SET.followRise / SET.followThrough) * deltaSeconds;
      wantedDrop = SET.pelvisDrop.push;
    }

    const isUp = action.kind === 'set' || this.followThrough > 0;
    const rate = this.isGuiding ? SET.contactRate : isUp ? SET.inRate : SET.outRate;
    this.setAmount += ((isUp ? 1 : 0) - this.setAmount) * (1 - Math.exp(-rate * deltaSeconds));
    this.setDrop += (wantedDrop - this.setDrop) * (1 - Math.exp(-SET.dropRate * deltaSeconds));
  }

  /** Follows the clock of the approach and jump, and lets the landing fade into whatever comes next. */
  private updateSpike(state: PlayerState, ball: THREE.Vector3, deltaSeconds: number): void {
    const { action, position } = state;
    const { smoothstep } = THREE.MathUtils;
    this.ballInHand = Math.max(this.ballInHand - deltaSeconds / SERVE_LET_GO_SECONDS, 0);
    this.heldBall.addScaledVector(this.tossSpeed, deltaSeconds * this.tossesWithHitting);
    this.tossSpeed.multiplyScalar(Math.exp(-TOSS_REACH_RATE * deltaSeconds));
    // Follows the aim from takeoff, or a server's step in, until the hand meets the ball, then lets go.
    const canAim = (action.kind === 'spike' && secondsSinceTakeoff(action) >= 0) || (action.kind === 'serve' && (action.type === 'topspin' ? (secondsSinceServeJump(action) ?? -1) >= 0 : hasSteppedIn(state)));
    const isAiming = canAim && (action.swing === null || action.swing.elapsed < action.swing.contactAt);
    this.aimTurn += ((isAiming ? aimOf(state) * (action.kind === 'serve' ? AIM_TURN.serveYaw : AIM_TURN.yaw) : 0) - this.aimTurn) * (1 - Math.exp(-AIM_TURN.rate * deltaSeconds));
    const { spikeKeys: oldKeys, spikeTime: oldTime } = this;
    for (const [name, offset] of this.keyOffset) this.keyOffset.set(name, offset * Math.exp(-KEY_SWITCH_RATE * deltaSeconds));
    if (action.kind === 'spike' || action.kind === 'serve') {
      if (action.kind === 'spike') {
        this.spikeKeys = SPIKE_KEYS;
        this.fold = NO_FOLD;
        this.spikeFadeOut = SPIKE_FADE_OUT;
        this.spikeTime = secondsSinceTakeoff(action);
        this.spikeAmount = smoothstep(action.elapsed, 0, SPIKE_FADE_IN_SECONDS);
      } else {
        const sinceJump = secondsSinceServeJump(action);
        const isTopspin = action.type === 'topspin';
        this.tossesWithHitting += ((isTopspin ? 1 : 0) - this.tossesWithHitting) * (1 - Math.exp(-KEY_SWITCH_RATE * deltaSeconds));
        if (isTopspin && sinceJump === null) {
          this.spikeKeys = TOPSPIN_KEYS; // waiting in its first pose
          this.spikeTime = TOPSPIN_KEYS[0].at;
          this.spikeFadeOut = { from: this.spikeTime, to: this.spikeTime + SERVE_FADE_OUT_SECONDS };
        } else if (action.jump === null || sinceJump === null || action.type === 'standing') {
          this.spikeKeys = SERVE_KEYS;
          this.fold = NO_FOLD;
          this.spikeTime = action.phase === 'toss' ? action.elapsed : action.elapsed - SERVE_ACTION.liftSeconds;
          this.spikeFadeOut = { from: this.spikeTime, to: this.spikeTime + SERVE_FADE_OUT_SECONDS };
        } else {
          const { keys, airSeconds, fold } = SERVE_JUMP_LOOKS[action.type];
          this.fold = fold;
          this.spikeKeys = keys;
          // In the air the poses are stretched over this jump, so that they land with it.
          this.spikeTime = sinceJump < 0 ? sinceJump : (sinceJump * airSeconds) / serveAirSeconds(action.jump);
          this.spikeFadeOut = { from: airSeconds + SERVE_JUMP_FADE_OUT.from, to: airSeconds + SERVE_JUMP_FADE_OUT.to };
        }
        this.spikeAmount += (1 - this.spikeAmount) * (1 - Math.exp(-SERVE_FADE_IN_RATE * deltaSeconds));
        if (action.phase !== 'toss') {
          this.ballInHand = 1;
          this.tossSpeed.copy(this.heldBall);
          this.heldBall.subVectors(ball, position);
          this.heldBall.y -= SERVE_HAND_UNDER_BALL;
          this.tossSpeed.subVectors(this.heldBall, this.tossSpeed).divideScalar(deltaSeconds).clampLength(0, MAX_TOSS_REACH_SPEED);
        }
      }
      if (this.spikeKeys !== oldKeys) this.keepPose(oldKeys, oldTime);
      const { swing } = action;
      this.swingKeys = swing?.isTip ? TIP_KEYS : this.spikeKeys === TOPSPIN_KEYS ? TOPSPIN_SWING_KEYS : SWING_KEYS;
      this.swingProgress = swing ? Math.min(swing.elapsed / swing.contactAt, 1) : 0;
      this.swingSince = swing ? swing.elapsed - swing.contactAt : -1;
      if (swing) {
        this.swingPoint.copy(swing.point);
        this.isTip = swing.isTip;
      }
    } else if (this.spikeAmount > 0) {
      this.spikeTime += deltaSeconds;
      this.swingSince += deltaSeconds;
      const left = 1 - smoothstep(this.spikeTime, this.spikeFadeOut.from, this.spikeFadeOut.to);
      this.spikeAmount = Math.min(this.spikeAmount, left);
    }
  }

  /** Carries the difference between the old poses and the new ones over, to fade from there. */
  private keepPose(keys: readonly Keyframe<SpikeName>[], time: number): void {
    for (const name of SPIKE_NAMES) {
      const old = sampleKeyframes(keys, name, time) + (this.keyOffset.get(name) ?? 0);
      // With the pose faded out there is nothing to carry over.
      this.keyOffset.set(name, (old - sampleKeyframes(this.spikeKeys, name, this.spikeTime)) * this.spikeAmount);
    }
  }

  /** Sinks with the load, throws the arms up with the jump, and moves the hands sideways to meet the ball. */
  private updateBlock({ action, position, half }: PlayerState, ball: THREE.Vector3, deltaSeconds: number): void {
    const { lerp, clamp, smoothstep } = THREE.MathUtils;
    const share = (rate: number): number => 1 - Math.exp(-rate * deltaSeconds);
    const isBlocking = action.kind === 'block';
    const isUp = isBlocking && action.phase === 'jump';
    this.blockAmount += ((isBlocking ? 1 : 0) - this.blockAmount) * share(isBlocking ? BLOCK.inRate : BLOCK.outRate);

    let wantedDrop = BLOCK.drop.landing;
    if (isUp) wantedDrop = BLOCK.drop.air;
    else if (isBlocking) wantedDrop = lerp(BLOCK.drop.rushed, BLOCK.drop.loaded, loadPower(action.held));
    this.blockDrop += (wantedDrop - this.blockDrop) * share(BLOCK.dropRate);
    this.blockArms += ((isUp ? 1 : 0) - this.blockArms) * share(BLOCK.armRate);

    const { from, to } = BLOCK.shiftWithin;
    const nearness = 1 - smoothstep(Math.abs(ball.z), to, from);
    const toBall = clamp((ball.x - position.x) * sideSign(half), -BLOCK.maxShift, BLOCK.maxShift);
    this.blockShift += ((isUp ? toBall * nearness : 0) - this.blockShift) * share(BLOCK.shiftRate);
  }

  /** Puts both hands on the dead ball, or as near to it as they reach, and lets them follow through after a throw. */
  private updateHold({ isHoldingBall, position }: PlayerState, ball: THREE.Vector3, deltaSeconds: number): void {
    const rate = isHoldingBall ? HOLD.inRate : HOLD.outRate;
    this.holdAmount += ((isHoldingBall ? 1 : 0) - this.holdAmount) * (1 - Math.exp(-rate * deltaSeconds));
    if (this.holdAmount < 0.005) this.holdAmount = 0;
    const { from, to } = HOLD.height;
    if (isHoldingBall) {
      this.holdPoint.subVectors(ball, position).setY(0).clampLength(0, HOLD.reach);
      this.holdPoint.y = THREE.MathUtils.clamp(ball.y - position.y, from, to);
    } else if (this.holdAmount > 0) {
      this.holdPoint.y = Math.min(this.holdPoint.y + HOLD.followRise * deltaSeconds, to);
    }
  }

  /** Poses the body for a reaction to a point. Hops only lift the drawing; the player stays on the sand. */
  private updateCheer(state: PlayerState, leadFoot: number, deltaSeconds: number): void {
    const { pose, cheer } = this;
    const { celebration, action, walkBack, yaw } = state;
    // Walking back, the last pose fades out. Placed for the serve right away, there is nothing to fade.
    if (celebration === null && (walkBack === null || this.cheerAmount < 0.01)) {
      this.cheerAmount = 0;
      return;
    }
    const isRunningToSlap = celebration?.kind === 'highFive' && celebration.slap === null;
    const isOn =
      celebration !== null && celebration.elapsed > 0 && action.kind === 'free' && !this.footwork.isRunning && !isRunningToSlap;
    const share = (rate: number): number => 1 - Math.exp(-rate * deltaSeconds);
    const follow = this.cheerAmount < 0.02 ? 1 : share(CHEER.poseRate); // nothing to blend from yet
    this.cheerAmount += ((isOn ? 1 : 0) - this.cheerAmount) * share(CHEER.inRate);

    const wanted = celebration ? cheerPose(celebration) : null;
    if (wanted) {
      cheer.drop += (wanted.drop - cheer.drop) * follow;
      cheer.tilt += (wanted.tilt - cheer.tilt) * follow;
      cheer.hop += (wanted.hop - cheer.hop) * follow;
      cheer.hipsBack += (wanted.hipsBack - cheer.hipsBack) * follow;
      cheer.elbowsUp += (wanted.elbowsUp - cheer.elbowsUp) * follow;
    }

    const amount = this.cheerAmount;
    const forward = forwardOf(yaw);
    const hop = cheer.hop * amount;
    pose.pelvis.y = THREE.MathUtils.lerp(pose.pelvis.y, STANDING_PELVIS_HEIGHT - cheer.drop, amount) + hop;
    pose.pelvis.x -= forward.x * cheer.hipsBack * amount;
    pose.pelvis.z -= forward.z * cheer.hipsBack * amount;
    for (const foot of pose.feet) {
      foot.ankle.y += hop;
      foot.toeDown += CHEER.armsUp.toeDown * Math.min(hop / CHEER.armsUp.hop, 1);
    }
    setTiltedYaw(cheerRotation, tilt.set(forward.x, 0, forward.z).multiplyScalar(cheer.tilt).add(this.lean), yaw);
    pose.chestRotation.slerp(cheerRotation, amount);

    if (celebration === null || wanted === null) return; // the hands stay where they were
    for (const index of [LEFT, RIGHT]) {
      const side = SIDES[index];
      const hand = index === leadFoot ? wanted.otherHand : wanted.hitHand;
      wantedHands.set(side * hand.x, hand.y, hand.z);
      if (celebration.kind === 'handsOnKnees') {
        const { ahead, side: apart, height } = CHEER.handsOnKnees;
        toHandSpace(pose, fromHips(yaw, ahead, side * apart, height, platform), wantedHands);
      } else if (wanted.slap > 0 && index !== leadFoot && state.teammate) {
        // Both hands go to the same place halfway between the two players.
        platform.subVectors(state.teammate.position, state.position).multiplyScalar(0.5).setY(CELEBRATION.highFive.height);
        wantedHands.lerp(toHandSpace(pose, platform, divePlace), wanted.slap);
      }
      cheer.hands[index].lerp(wantedHands, wanted.slap > 0 ? Math.max(follow, share(2 * CHEER.poseRate)) : follow);
    }
  }

  /** Follows the clock of the dive, and fades out while the player gets up. */
  private updateDive({ action }: PlayerState, deltaSeconds: number): void {
    const { smoothstep } = THREE.MathUtils;
    if (action.kind === 'dive') {
      if (action.elapsed < this.diveTime || this.diveAmount === 0) this.diveReach.copy(action.reach);
      this.diveTime = action.elapsed;
      this.diveReach.lerp(action.reach, 1 - Math.exp(-DIVE_REACH_RATE * deltaSeconds));
      this.diveAmount = Math.max(this.diveAmount, smoothstep(this.diveTime, 0, DIVE_FADE_IN_SECONDS));
    } else {
      this.diveTime += deltaSeconds;
    }
    const left = 1 - smoothstep(this.diveTime, DIVE_FADE_OUT.from, DIVE_FADE_OUT.to);
    this.diveAmount = Math.min(this.diveAmount, left);
  }

  /** Tips the whole body into the dive: hips, chest and feet. The hands follow in `diveHand`. */
  private layDown(yaw: number, leadFoot: number): void {
    const { pose, diveAmount } = this;
    pose.kneesDown = 0;
    if (diveAmount === 0) return;
    const at = (name: DiveName): number => sampleKeyframes(DIVE_KEYS, name, this.diveTime);
    const forward = forwardOf(yaw);

    pose.pelvis.lerp(divePlace.set(0, at('hips'), 0), diveAmount);
    setTiltedYaw(diveRotation, tilt.set(forward.x, 0, forward.z).multiplyScalar(at('hipTilt')), yaw);
    pose.pelvisRotation.slerp(diveRotation, diveAmount);
    setTiltedYaw(diveRotation, tilt.set(forward.x, 0, forward.z).multiplyScalar(at('chestTilt')), yaw);
    pose.chestRotation.slerp(diveRotation, diveAmount);

    pose.kneesDown = at('kneesDown') * diveAmount;
    for (const index of [LEFT, RIGHT]) {
      const leg = index === leadFoot ? 'push' : 'trail';
      const foot = pose.feet[index];
      fromHips(yaw, at(`${leg}Ahead`), SIDES[index] * DIVE_FOOT_SIDE, at(`${leg}Height`), divePlace);
      foot.ankle.lerp(divePlace, diveAmount);
      foot.yaw += wrapAngle(yaw - foot.yaw) * diveAmount;
      foot.toeDown = THREE.MathUtils.lerp(foot.toeDown, at(`${leg}Toe`), diveAmount);
    }
  }

  /** On the ball as a platform, then flat on the sand to catch the body and push it up again. */
  private diveHand(side: number, yaw: number): THREE.Vector3 {
    const at = (name: DiveName): number => sampleKeyframes(DIVE_KEYS, name, this.diveTime);
    const { forward, height } = divePlatformAt(this.diveTime);
    fromHips(yaw, forward, side * DIVE_HAND_SIDE, height - DIVE_HAND_UNDER_BALL, platform).add(this.diveReach);
    fromHips(yaw, at('handAhead'), side * at('handSide'), at('handHeight'), divePlace);
    platform.lerp(divePlace, at('plant'));
    return toHandSpace(this.pose, platform, divePlace);
  }

  /** Sends the swinging hand to the ball itself. Keeps the last aim after contact, for the follow-through to start from. */
  private aimSwing(side: number): void {
    const hasLeftBall = this.swingSince > SWING_HAND_SETTLE_SECONDS / 3;
    if (this.swingProgress === 0 || hasLeftBall) return;
    const atContact = this.swingKeys.find(({ at }) => at === 0)!;
    const hand = this.isTip ? TIP_HAND : SWING_HAND;
    toHandSpace(this.pose, this.swingPoint, ballAtHit);
    ballAtHit.y -= hand.under;
    ballAtHit.z += hand.behind;
    this.swingOffset.set(
      ballAtHit.x - side * atContact.hitX,
      ballAtHit.y - atContact.hitY,
      ballAtHit.z - atContact.hitZ,
    );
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
  private updateHead(state: PlayerState, ball: THREE.Vector3, deltaSeconds: number): void {
    const { celebration, teammate } = state;
    const isBeaten = celebration?.kind === 'headInHands' || celebration?.kind === 'handsOnKnees';
    const lookAt = celebration && teammate ? platform.copy(teammate.position).setY(HEAD_HEIGHT) : ball;
    const dx = lookAt.x - state.position.x;
    const dy = lookAt.y - (state.position.y + HEAD_HEIGHT);
    const dz = lookAt.z - state.position.z;

    let wantedYaw = wrapAngle(yawToward(dx, dz) - state.yaw);
    let wantedPitch = Math.atan2(dy, Math.max(Math.hypot(dx, dz), 0.5));
    if (Math.abs(wantedYaw) > HEAD_GIVE_UP_YAW) {
      wantedYaw = 0;
      wantedPitch = 0;
    }
    if (isBeaten) {
      wantedYaw = 0;
      wantedPitch = CHEER.lookDown;
    }
    const share = 1 - Math.exp(-HEAD_TURN_RATE * deltaSeconds);
    this.headYaw += (THREE.MathUtils.clamp(wantedYaw, -HEAD_MAX_YAW, HEAD_MAX_YAW) - this.headYaw) * share;
    this.headPitch += (THREE.MathUtils.clamp(wantedPitch, isBeaten ? CHEER.lookDown : -0.5, 0.9) - this.headPitch) * share;

    this.pose.headRotation
      .setFromAxisAngle(UP, state.yaw + this.headYaw)
      .multiply(turn.setFromAxisAngle(axis.set(1, 0, 0), this.headPitch));
  }
}

interface CheerPose {
  drop: number;
  tilt: number;
  hop: number;
  hipsBack: number;
  elbowsUp: number;
  slap: number; // 0 = the hitting hand is where `hitHand` says, 1 = at the teammate's hand
  hitHand: { x: number; y: number; z: number };
  otherHand: { x: number; y: number; z: number };
}

/** What the body wants to look like at this moment of a reaction. */
function cheerPose({ kind, elapsed, slap, isFinal }: Celebration): CheerPose {
  const { lerp, smoothstep } = THREE.MathUtils;
  const time = Math.max(elapsed, 0);
  const still = { drop: 0.03, tilt: 0.08, hop: 0, hipsBack: 0, elbowsUp: 0, slap: 0, hitHand: CHEER.restHand, otherHand: CHEER.restHand };
  switch (kind) {
    case 'highFive': {
      const { contactAt, slapSeconds } = CELEBRATION.highFive;
      const since = slap ?? 0;
      const reach = smoothstep(since, contactAt * 0.5, contactAt) * (1 - smoothstep(since, contactAt + 0.1, slapSeconds));
      return { ...still, slap: reach, hitHand: CHEER.raised };
    }
    case 'armsUp': {
      const { seconds, hand, hop, hopFinal, landingDrop } = CHEER.armsUp;
      const height = Math.sin(Math.PI * ((time / seconds) % 1)); // 0 on the sand, 1 at the top
      return {
        ...still,
        drop: landingDrop * (1 - Math.min(height * 2, 1)),
        hop: height * (isFinal ? hopFinal : hop),
        hitHand: hand,
        otherHand: hand,
      };
    }
    case 'fist': {
      const { seconds, up, down, drop, tilt: lean } = CHEER.fist;
      const pull = (1 - Math.cos((2 * Math.PI * time) / seconds)) / 2; // 0 = fist up, 1 = pulled down
      const hitHand = { x: lerp(up.x, down.x, pull), y: lerp(up.y, down.y, pull), z: lerp(up.z, down.z, pull) };
      return { ...still, drop: still.drop + drop * pull, tilt: still.tilt + lean * pull, hitHand };
    }
    case 'headInHands': {
      const { hand, drop, tilt: lean } = CHEER.headInHands;
      return { ...still, drop, tilt: lean, elbowsUp: 1, hitHand: hand, otherHand: hand };
    }
    case 'handsOnKnees': {
      const { drop, tilt: lean, hipsBack } = CHEER.handsOnKnees;
      return { ...still, drop, tilt: lean, hipsBack };
    }
  }
}

/** A place given from the point on the sand under the hips, for a body facing `yaw`. `right` is the player's right. */
function fromHips(yaw: number, ahead: number, right: number, height: number, out: THREE.Vector3): THREE.Vector3 {
  const forward = forwardOf(yaw);
  return out.set(forward.x * ahead - forward.z * right, height, forward.z * ahead + forward.x * right);
}

/** The approach and jump the feet have to follow: of a spike or of a jump serve. */
function runAndJumpOf({ action, half }: PlayerState): FootworkInput['spike'] {
  const netYaw = yawToNet(half);
  if (action.kind === 'spike') {
    const { groundSeconds, path, takeoff } = action;
    return { sinceTakeoff: secondsSinceTakeoff(action), groundSeconds, firstStep: path[1], takeoff, netYaw, jump: SPIKE_JUMP };
  }
  if (action.kind !== 'serve' || action.jump === null || action.type === 'standing') return null;
  const { groundSeconds, path, takeoff, isHop } = action.jump;
  const jump = { airSeconds: serveAirSeconds(action.jump), kick: isHop ? HOP_KICK : SERVE_JUMP_LOOKS[action.type].kick, keys: SERVE_AIR };
  return { sinceTakeoff: secondsSinceServeJump(action) ?? 0, groundSeconds, firstStep: path[1], takeoff, netYaw, jump };
}

/** The server has begun the step into the court, or stands there after it. */
function hasSteppedIn({ action }: PlayerState): boolean {
  return action.kind === 'serve' && action.phase === 'toss' && action.elapsed >= SERVE_ACTION.step.from;
}

/** A rotation that faces `yaw`, then tips toward `tiltToward` (its length is the angle in radians). */
function setTiltedYaw(out: THREE.Quaternion, tiltToward: THREE.Vector3, yaw: number): void {
  out.setFromAxisAngle(UP, yaw);
  const angle = tiltToward.length();
  if (angle < 1e-5) return;
  axis.crossVectors(UP, tiltToward).divideScalar(angle); // horizontal, at right angles to the tilt
  out.premultiply(turn.setFromAxisAngle(axis, angle));
}
