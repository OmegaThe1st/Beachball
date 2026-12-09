// All tunable numbers live here so there are no "magic numbers" scattered around.
// Coordinate convention: X = court width, Y = height, Z = court length. Net at Z = 0.

export const COURT_WIDTH = 8;   // size along X
export const COURT_LENGTH = 16; // size along Z

export const HALF_WIDTH = COURT_WIDTH / 2;   // 4
export const HALF_LENGTH = COURT_LENGTH / 2; // 8

export const LINE_THICKNESS = 0.12;

export const NET_HEIGHT = 2.4;
export const NET_TAPE_HEIGHT = 0.2;
export const NET_POST_RADIUS = 0.08;
export const NET_THICKNESS = 0.04;
// Posts stand just outside the sideline so players never collide with them.
export const NET_POST_OFFSET = 0.3;

export const PLAYER_RADIUS = 0.4;
export const PLAYER_HEIGHT = 1.8; // total height, including the rounded caps

// Movement tuning (velocity-based). All speeds are in units per second.
export const PLAYER_MAX_SPEED = 5;        // top running speed
export const PLAYER_ACCELERATION = 30;    // units/s^2 while a movement key is held (rest -> full speed in ~0.17 s)
export const PLAYER_DECELERATION = 35;    // units/s^2 while no key is held (full speed -> stop in ~0.14 s)
export const PLAYER_AIR_DECELERATION = 3; // units/s^2 of slowdown while airborne (you keep most of your takeoff speed)
export const PLAYER_JUMP_GRAVITY = 11;    // m/s^2 pulling the player down. Lower than the ball's, for a longer hang time

// Starting spots: the human is on the +Z half, the AI on the -Z half.
export const HUMAN_START_Z = 4;
export const AI_START_Z = -4;

// The net's collision rectangle spans from post to post (the posts stand at +/- this X).
export const NET_HALF_WIDTH = HALF_WIDTH + NET_POST_OFFSET; // 4.3

// ---------------------------------------------------------------------------
// Ball and ball physics. Scale: 1 unit = 1 meter, so speeds are in m/s.
// ---------------------------------------------------------------------------
export const BALL_RADIUS = 0.25; // stylized: a real ball is ~0.105, but that would be tiny on screen

export const GRAVITY = 14; // m/s^2, pulling toward -Y

// Sand: absorbs almost all of the impact.
export const SAND_RESTITUTION = 0.15;            // fraction of downward speed kept as upward bounce speed
export const SAND_IMPACT_TANGENT_RETENTION = 0.6; // fraction of horizontal speed kept after a real impact
export const SAND_SPIN_RETENTION = 0.5;           // fraction of spin kept after a real impact
export const SAND_IMPACT_MIN_SPEED = 0.5;         // slower than this is "resting contact", not an impact
export const SAND_ROLL_DECELERATION = 8;          // horizontal slowdown while sliding on sand (m/s^2)

// Anti-jitter: a bounce that would leave the ball slower than this becomes no bounce at all.
// (One physics substep of gravity adds only ~0.08 m/s, so this is safely above that noise.)
export const BOUNCE_CUTOFF_SPEED = 0.8;

// The ball counts as settled (at rest) once its horizontal sliding speed falls below this.
export const SETTLE_SPEED = 0.1;

// Net: a soft, absorbing surface.
export const NET_RESTITUTION = 0.2;         // fraction of the speed into the net returned as rebound
export const NET_TANGENT_RETENTION = 0.85;  // fraction of sliding speed kept when first touching the net
export const NET_SPIN_RETENTION = 0.7;      // fraction of spin kept when first touching the net

// Stepping: each frame is split into small substeps so fast balls cannot skip through the net.
export const MAX_SUBSTEP_SECONDS = 1 / 120;
export const MAX_STEP_DISTANCE_FACTOR = 0.5; // a substep never moves the ball more than this * its radius
export const MAX_SUBSTEPS_PER_FRAME = 32;

export const COLORS = {
  sky: 0x87ceeb,
  sand: 0xe8d29a,
  line: 0xffffff,
  net: 0xf5f5f5,
  netTape: 0xffffff,
  post: 0x444444,
  human: 0x2f7fff,
  ai: 0xe5484d,
  ballWhite: 0xfafafa,
  ballYellow: 0xffd23f,
  ballBlue: 0x2a6fdb,
} as const;
