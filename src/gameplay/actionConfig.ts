// Every tunable number for player actions, grouped by action.
// Distances are in meters, times in seconds.

/** After touching the ball, the same player cannot touch it again for this long. */
export const TOUCH_LOCKOUT_SECONDS = 0.3;

/**
 * Receive: a low forearm pass. Press Space as the ball arrives.
 *  - Positioning: how close the ball comes to the platform (the joined forearms).
 *  - Timing: how long before the ball's arrival Space was pressed.
 * Quality is the two multiplied. It decides how close the pass gets to the setter.
 */
export const RECEIVE = {
  // The platform: this far in front of the player, this high above the sand.
  platform: { forward: 0.42, height: 0.78 },
  perfectRadius: 0.28, // ball within this of the platform: perfect positioning...
  maxReach: 0.95,      // ...falling off to here. Beyond it, the player cannot reach the ball
  qualityAtMaxReach: 0.2,

  // Lead = seconds between the press and the ball's arrival. Negative = pressed after it arrived.
  timing: { tooLate: -0.1, perfectFrom: -0.02, perfectTo: 0.14, tooEarly: 0.32 },
  qualityAtTimingEdge: 0.25,

  movementScale: 0.35, // speed while the platform is out
  recoverySeconds: { contact: 0.16, whiff: 0.32 },

  // The pass: a high, easy ball that comes down into the setter's hands.
  target: { x: 0, height: 2.0, netDistance: 1.7 },
  apexHeight: { best: 4.2, worst: 2.9 },  // a poor pass also leaves less time
  earlyShortfall: 0.5,    // the worst early press loses this share of the distance (the ball drops short)
  lateApexLoss: 0.8,      // the worst late press flattens the pass by this many meters
  deflection: 2.2,        // how strongly an off-center ball glances off sideways
  minNetDistance: 0.6,    // even a bad pass stays on the player's own side
  backspin: 4,            // radians per second, visual only
} as const;

/** In the order J goes through them. Left and right are as the setter sees them, facing the net. */
export const SET_POSITIONS = ['left', 'middle', 'right'] as const;
export type SetPosition = (typeof SET_POSITIONS)[number];

/** In the order K goes through them. */
export const SET_TEMPOS = ['slow', 'medium', 'fast'] as const;
export type SetTempo = (typeof SET_TEMPOS)[number];

/**
 * Set: happens by itself when a teammate's pass comes down to the setter's hands.
 * Quality is positioning only: how close the ball comes to the hands' usual place.
 */
export const SET = {
  // Every pass starts with the first position and the first tempo above.

  // The ball's center when it meets the hands and when it leaves them, and how far in front of the player.
  hands: { forward: 0.34, height: 2.05, releaseHeight: 2.12 },
  perfectRadius: 0.28,
  maxReach: 0.8,
  qualityAtMaxReach: 0.25,
  lateGraceSeconds: 0.06, // a setter who arrives this late still gets the ball, a little lower

  raiseSeconds: 0.45,   // the hands go up this long before the ball arrives...
  raiseMargin: 0.3,     // ...even if it looks this far out of reach, as the setter may still get there
  contactSeconds: 0.22, // how long the hands guide the ball. The choice locks when it ends
  releaseOffset: 0.5,   // an off-center ball leaves this share as far off as it came

  movementScale: { ready: 0.8, contact: 0.15 },
  recoverySeconds: 0.15,

  // The set: from the hands to the point where the spiker should hit it, in exactly the tempo's time.
  flightSeconds: { fast: 0.6, medium: 0.95, slow: 1.35 },
  target: { x: { left: -3, middle: 0, right: 3 }, height: 3, netDistance: 1 },
  drift: 1.8,           // how strongly a poor set goes off toward the side the setter reached to
  minNetDistance: 0.5,
  spin: 3,              // radians per second, visual only
} as const;
