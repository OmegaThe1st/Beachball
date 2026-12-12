// Every tunable number for player actions lives here, grouped by action.
// Distances are in meters, times in seconds, speeds in m/s, angles in degrees unless noted.

import { MeterZones } from './timing';

export const INPUT_KEYS = {
  set: 'KeyK',
  spike: 'KeyJ',
  dig: 'Space',
  serve: 'KeyI',
  left: 'KeyA',
  right: 'KeyD',
} as const;

// Set target zones (see gameplay/setZones.ts): keys 1-6 pick a zone on the opponent's court,
// 0 clears the choice (the player goes back to facing the ball).
export const SET_ZONE_KEYS: Record<string, number> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
  Digit5: 5,
  Digit6: 6,
};
export const SET_ZONE_CLEAR_KEY = 'Digit0';

// ---------------------------------------------------------------------------
// Contact reach. Each action has an "ideal contact point" in front of the player. The ball
// can be played if it is within `maxReach` of that point, and the closer, the better the contact.
//   forward: how far ahead of the player (along the facing direction)
//   height:  how high above the player's FEET (so a jump raises it automatically)
// ---------------------------------------------------------------------------
export interface ReachSpec {
  forward: number;
  height: number;
  perfectRadius: number; // inside this: quality 1
  maxReach: number;      // beyond this: no contact
}

export const REACH = {
  dig: { forward: 0.55, height: 0.9, perfectRadius: 0.3, maxReach: 1.1 },
  set: { forward: 0.35, height: 1.9, perfectRadius: 0.35, maxReach: 1.0 },
  spike: { forward: 0.3, height: 2.3, perfectRadius: 0.45, maxReach: 1.2 },
} as const satisfies Record<string, ReachSpec>;

export const MIN_CONTACT_QUALITY = 0.35;  // quality right at the edge of reach
export const CONTACT_LOCKOUT_SECONDS = 0.3; // after a contact, the same player cannot touch the ball again

export const FACING = {
  turnRateDegPerSecond: 720, // how fast the player turns toward the ball while grounded
};

// ---------------------------------------------------------------------------
// Set (K): hold to charge, release to set. The best set is in the MIDDLE of the meter.
// ---------------------------------------------------------------------------
export const SET = {
  chargeSeconds: 1.2,
  zones: { perfect: [0.45, 0.65], good: [0.3, 0.8], weak: [0.12, 0.95] } as MeterZones,
  contactWindowSeconds: 0.15,
  recoverySeconds: { contact: 0.25, whiff: 0.4 },
  movementScale: 0.6,   // you can still move while charging, but slower
  angleDeg: 70,         // steep, so the set is high and controlled
  minRange: 1.5,        // distance the ball travels with no charge
  idealPower: 0.55,     // the middle of the perfect band
  idealRange: 3.0,      // ideal set: lands a short, spikeable distance ahead
  maxRange: 8.0,        // fully charged: sails far (over the net from mid-court)
  backspinRadPerSecond: 4,
  deflectionPerMeter: 1.5, // how much off-center contact bends the set
} as const;

// ---------------------------------------------------------------------------
// Dig (Space): a short contact window. Where the ball is when contact happens decides quality.
// ---------------------------------------------------------------------------
export const DIG = {
  windowSeconds: 0.2,
  recoverySeconds: { contact: 0.2, whiff: 0.35 },
  // A dig is a high, controlled pass: it peaks at this height, so the next player gets about the same
  // hang time (~1.3-1.5 s) whether the dig was short or long. A scraped dig peaks lower.
  apexHeight: { perfect: 4.2, zeroQuality: 3.4 },
  targetDepthFromNet: 1.8, // the dig aims at a spot this far from the net, on your own half (a setting spot)
  aimShift: 1.0,           // holding A or D at contact shifts the target this far sideways
  minDepthFromNet: 0.8, // a dig never lands closer to the net than this, so it cannot be sent over
  minRange: 1.5,
  maxRange: 9.0,
  rangeAtZeroQuality: 0.9, // a scraped dig only travels this fraction of the intended distance
  deflectionPerMeter: 1.5,
  backspinRadPerSecond: 3,
} as const;

// ---------------------------------------------------------------------------
// Spike (J): hold to charge the jump, release to jump, press to start the swing meter,
// press again to swing.
// ---------------------------------------------------------------------------
export const JUMP = {
  chargeSeconds: 1.0,
  zones: { perfect: [0.62, 0.78], good: [0.5, 0.9], weak: [0.2, 1.0] } as MeterZones,
  minHeight: 0.3,
  maxHeight: 1.0,
  movementScale: 0.6, // while holding J on the ground
} as const;

// The swing meter starts the moment the jump starts. 0.7 s puts its perfect band (0.55-0.70 of the
// meter = 0.39-0.49 s after takeoff) around the top of a full jump (about 0.43 s after takeoff).
export const SWING = {
  seconds: 0.7,
  zones: { perfect: [0.55, 0.7], good: [0.45, 0.8], weak: [0.3, 0.92] } as MeterZones,
  contactWindowSeconds: 0.1,
} as const;

export const SPIKE = {
  speed: { perfect: 20, good: 15 },
  speedAtZeroQuality: 0.75, // a poorly positioned hit keeps this fraction of the speed
  targetX: 0,               // the seam between the opponent's two defensive zones...
  targetDepthFromNet: 5,    // ...on the opponent's half, this far from the net
  maxAim: 3.0,              // A/D can shift the target this far to either side
  aimSpeed: 3.0,            // meters per second while A or D is held in the air
  deflectionPerMeter: 1.0,
  topspinRadPerSecond: 25,
  recoverySeconds: { contact: 0.3, whiff: 0.3 },
  landingRecoverySeconds: 0.25, // cancelled spike attempts when the player lands
  tip: {
    angleDeg: 50,
    targetDepthFromNet: 2.0, // a tip drops just over the net
    aimFactor: 0.5,
    spinRadPerSecond: 3,
  },
} as const;

// ---------------------------------------------------------------------------
// Serve (I): standing float serve. A/D rotate before serving, then a timing meter sets power.
// ---------------------------------------------------------------------------
export const SERVE = {
  holdForward: 0.45,
  holdHeight: 2.0, // held high, so the camera (which looks from behind) can see it above the player's head
  rotationStepDeg: 10,
  maxRotationDeg: 30,
  timingSeconds: 1.0,
  zones: { perfect: [0.55, 0.7], good: [0.4, 0.85], weak: [0, 1] } as MeterZones,
  speedMultiplier: { min: 0.6, max: 1.4 }, // 1.0 anywhere in the perfect band
  // The ideal serve lands this far past the net along your facing line, on an arc solved to clear
  // the net by `netClearance` meters. So it works the same from anywhere on your half, including the
  // back edge. Timing then scales the power (see speedMultiplier above).
  targetDepthFromNet: 6,
  netClearance: 0.6,
  // Used only when you face too sideways for the net-clearing arc to make sense:
  fallbackAngleDeg: 33,
  fallbackRange: 12,
  spinRadPerSecond: 2, // float serve: almost no spin
  recoverySeconds: 0.5,
} as const;
