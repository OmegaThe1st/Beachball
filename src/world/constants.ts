// All tunable numbers live here so there are no "magic numbers" scattered around.
// Coordinate convention: X = court width, Y = height, Z = court length. Net at Z = 0.

export const COURT_WIDTH = 8;   // size along X
export const COURT_LENGTH = 16; // size along Z

export const HALF_WIDTH = COURT_WIDTH / 2;   // 4
export const HALF_LENGTH = COURT_LENGTH / 2; // 8

export const LINE_THICKNESS = 0.08;

// The line a spiker starts the approach from, measured from the net. The furthest spot from which every
// tempo still reaches the ball, even from 1 m to the side. If SPIKE's groundSeconds, maxApproachSpeed or
// jump change, this has to move with them (the fast set is the limit).
export const SPIKE_LINE_DISTANCE = 3.8;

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
export const PLAYER_ACCELERATION = 32;    // units/s^2 speeding up (rest -> full speed in ~0.16 s)
export const PLAYER_TURN_ACCELERATION = 48; // units/s^2 in a full reversal; gentler turns blend toward the line above
export const PLAYER_DECELERATION = 26;    // units/s^2 with no input (full speed -> stop in ~0.19 s, a ~0.5 m slide)

// Teammates give way to each other (see systems/playerSeparation.ts).
export const PLAYER_SEPARATION = 0.8;          // closer than this, they push each other apart. Below CELEBRATION.highFive.standApart
export const PLAYER_SEPARATION_RATE = 20;      // per second: the share of the overlap that is undone
export const PLAYER_SEPARATION_MAX_SPEED = 3;  // units/s, for each of the two
export const PLAYER_SEPARATION_SIDESTEP = 0.5; // how much of the push goes sideways, so two head-on runners slip past

// Facing (see systems/playerFacing.ts).
export const PLAYER_FACING_RESPONSE = 14;       // per second; higher turns faster (14 = about 90% of a turn in 0.16 s)
export const PLAYER_RUN_TURN_DEG = 50;          // how far a full-speed sideways run opens the body into the run
export const PLAYER_FACING_HOLD_DISTANCE = 0.6; // ball closer than this (seen from above): face the net instead

// Lean (visual only, see entities/playerAnimator.ts). The body tips into a run.
export const PLAYER_LEAN_PER_SPEED = 0.02;         // radians per m/s
export const PLAYER_LEAN_PER_ACCELERATION = 0.005; // radians per m/s^2
export const PLAYER_BRAKE_LEAN_PER_ACCELERATION = 0.002; // same, while slowing down; higher rocks back more on a stop
export const PLAYER_MAX_LEAN = 0.3;                // radians
export const PLAYER_LEAN_STIFFNESS = 16;           // how fast the body catches up; lower feels heavier
export const PLAYER_LEAN_DAMPING = 1;              // 1 = settles in one motion; below 1 sways past first

// The net's collision rectangle spans from post to post (the posts stand at +/- this X).
export const NET_HALF_WIDTH = HALF_WIDTH + NET_POST_OFFSET; // 4.3

// ---------------------------------------------------------------------------
// Ball and ball physics. Scale: 1 unit = 1 meter, so speeds are in m/s.
// ---------------------------------------------------------------------------
export const BALL_RADIUS = 0.15; // a bit larger than a real ball (~0.105) so it stays easy to follow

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
  wetSand: 0xc9ab74,
  shallow: 0x7fd3cd, // the sea, from the shore outward
  sea: 0x3fb0c6,
  deepSea: 0x2688b0,
  line: 0xffffff,
  net: 0xf5f5f5,
  netTape: 0xffffff,
  post: 0x444444,
  human: { jersey: 0x2f7fff, shorts: 0x1d2b4a, skin: 0xc98a5e, hair: 0x2b1d14 },
  teammate: { jersey: 0x2f7fff, shorts: 0xf2f2f2, skin: 0xe0ac84, hair: 0xc9963f },
  ai: { jersey: 0xe5484d, shorts: 0x3a1d24, skin: 0x8d5a3b, hair: 0x17110d },
  aiTeammate: { jersey: 0xe5484d, shorts: 0xf2f2f2, skin: 0xd9a27a, hair: 0x5a3418 },
  ballWhite: 0xfafafa,
  ballYellow: 0xffd23f,
  ballBlue: 0x2a6fdb,
} as const;
