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
export const PLAYER_SPEED = 5;    // units per second

// Starting spots: the human is on the +Z half, the AI on the -Z half.
export const HUMAN_START_Z = 4;
export const AI_START_Z = -4;

export const COLORS = {
  sky: 0x87ceeb,
  sand: 0xe8d29a,
  line: 0xffffff,
  net: 0xf5f5f5,
  netTape: 0xffffff,
  post: 0x444444,
  human: 0x2f7fff,
  ai: 0xe5484d,
} as const;
