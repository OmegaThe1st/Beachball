// Every tunable number for player actions, grouped by action.
// Distances are in meters, times in seconds.

/** After touching the ball, the same player cannot touch it again for this long. */
export const TOUCH_LOCKOUT_SECONDS = 0.3;

/** A team has to send the ball over with its third touch. Serves and blocks do not count. */
export const MAX_TOUCHES = 3;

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
  maxReach: 1.35,      // ...falling off to here, at the end of a lunge. Beyond it, the player cannot reach the ball
  upwardCost: 1.4,     // a ball above the platform counts as this much further away: nobody lunges upward
  triesWithin: 2.2,    // the arms still go toward a ball this close that they will not reach
  qualityAtMaxReach: 0.2,

  // Lead = seconds between the press and the ball's arrival. Negative = pressed after it arrived.
  timing: { tooLate: -0.1, perfectFrom: -0.02, perfectTo: 0.14, tooEarly: 0.32 },
  qualityAtTimingEdge: 0.25,
  bestQuality: 1,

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

/**
 * Free ball: what a receive or a dive becomes when it is the team's third touch. A high, easy ball over the
 * net that keeps the rally alive. It is forgiving: a poor one is shorter and easier to attack, but still goes over
 * unless it glances off far to the side.
 */
export const FREE_BALL = {
  depth: { best: 6.2, worst: 3.2 },
  apexHeight: 4.6,
  netClearance: 0.25,
  // From close to the net it has to go up steeply, so it lands no deeper than this many times the distance to it.
  depthPerNetDistance: 5,
  minDepth: 1.2,
  towardMiddle: 0.5, // it lands this share of the way from where it was hit toward the middle of the court
  deflection: 1.8,   // how strongly an off-center ball glances off sideways
} as const;

/**
 * Dive: a receive at full stretch, for a ball that is too far away. Press L.
 * The run carries into it, so a sprint goes far and a dive from standing only falls forward.
 * Rated like a receive. Lead counts from the start of the dive: early = the body is already coming down.
 * If `flightSeconds` or `seconds` change, the keyframes in playerAnimator.ts have to move with them.
 */
export const DIVE = {
  push: 2.2,            // m/s the legs add, toward the held direction
  // A dive toward the ball turns to it by up to this angle (radians), because the keys only give eight directions,
  // and slows down to this speed at the least, so that it does not fly past a ball that is close.
  aim: { maxTurn: 0.6, minSpeed: 0.8 },
  flightSeconds: 0.36,  // until the chest is on the sand
  landingSpeed: 0.55,   // share of the speed left after landing...
  slideDeceleration: 14, // ...which the sand stops quickly (m/s^2)
  seconds: 0.82,        // the whole dive, until the player is up and can move again
  turnRate: 24,         // per second: how fast the body turns into the dive

  // The platform goes from a low receive to full stretch. Ball center, from the point under the hips.
  platform: {
    start: { forward: 0.45, height: 0.66 },
    full: { forward: 0.85, height: 0.42 },
    stretchSeconds: 0.14,
  },
  perfectRadius: 0.3,
  maxReach: 0.75,
  upwardCost: 1,
  qualityAtMaxReach: 0.2,
  timing: { tooLate: 0, perfectFrom: 0.08, perfectTo: 0.28, tooEarly: 0.36 },
  qualityAtTimingEdge: 0.35,
  bestQuality: 0.8,     // even a perfect dive passes a little worse than a good standing receive

  outsideCourt: 1.2,    // meters past the lines a dive may carry the player
  netDistance: 0.95,    // the stretched body stays clear of the net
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
  basic: { position: 'middle', tempo: 'slow' }, // what a spiker sets when the setter took the first ball
  spin: 3,              // radians per second, visual only
} as const;

/**
 * Spike: the first press starts an automatic approach and jump toward the chosen set, the second hits.
 * The top of the jump comes groundSeconds + about 0.38 s after the press. Compare that with the set's
 * flightSeconds above: a slow set is approached just after it leaves the hands, a fast one well before.
 */
export const SPIKE = {
  groundSeconds: { fast: 0.48, medium: 0.65, slow: 0.82 }, // from the press to the feet leaving the sand
  // The rhythm is slow, slow, fast: an unhurried first step, a long gathering stride that picks up
  // speed, then a quick close of the feet that turns the speed into the jump.
  plantSeconds: 0.2, // from the gathering stride's landing to takeoff
  plantDistance: { min: 0.25, max: 0.6 }, // how far the body still travels in that time
  // The first step takes this share of the time before the plant, but covers only this share of the way.
  firstStep: {
    fast: { time: 0.46, distance: 0.38 },
    medium: { time: 0.48, distance: 0.35 },
    slow: { time: 0.5, distance: 0.34 },
  },
  maxApproachSpeed: 4.5, // average. A spiker who starts too far away takes off short of the ball
  jump: { height: 1, forwardSpeed: 1.6 },
  // Where the hand meets the ball, from the feet. At the top of the jump this is the set's target.
  contact: { side: 0.2, forward: 0.35, height: 2 },
  landingSpeedKept: 0.3,
  recoverySeconds: 0.28,

  missedApproachSeconds: 0.25, // this long after the best moment to start, it is better to play a free ball

  // The hit: a second press in the air. Two separate things decide how good it is.
  // 1. Synchronization: did the approach bring the body to the ball?
  perfectRadius: 0.2,  // ball passes within this of the contact point: perfect alignment...
  maxReach: 0.65,      // ...falling off to here. Beyond it, the swing misses
  qualityAtMaxReach: 0.3,
  contactHeight: { perfect: 2.85, worst: 2.3 }, // of the ball. Low = the jump came too early or too late
  qualityAtWorstHeight: 0.4,
  // 2. Timing: lead = seconds between the press and the ball reaching the contact point, as in RECEIVE.
  // High sets fall faster, so each tempo has its own window instead of leaving it to physics.
  timing: {
    fast: { tooLate: -0.03, perfectFrom: 0.03, perfectTo: 0.12, tooEarly: 0.24 },
    medium: { tooLate: -0.03, perfectFrom: 0.025, perfectTo: 0.135, tooEarly: 0.27 },
    slow: { tooLate: -0.03, perfectFrom: 0.02, perfectTo: 0.15, tooEarly: 0.3 },
  },
  qualityAtTimingEdge: 0.25,
  windowLostToPoorSync: 0.5, // the worst synchronization shrinks the perfect window by this share
  minSwingSeconds: 0.04,     // the arm needs this long, so a late press meets the ball lower
  whiffSwingSeconds: 0.12,

  // The shot: straight ahead, or angled toward a sideline by holding that direction at contact.
  depth: 6.3,
  // Angled shots land here: this far from the middle of the court, and a little shorter, which makes the angle
  // sharp enough to pass a blocker who lined up with the ball, but leaves a defender time to get there.
  angled: { x: 3, depth: 5.2 },
  shotSeconds: { best: 0.52, worst: 0.85 }, // flight time of a straight shot. 0.52 is about 14 m/s: time to react and step
  netClearance: 0.08,  // a low contact is hit slower, so it still clears the tape by this much
  earlyOvershoot: 2.4, // the worst early press floats this much deeper, which is out
  lateDrop: 5,         // the worst late press sends the ball down this much faster (m/s), into the net
  deflection: 3,       // how strongly an off-center ball glances off sideways
  topspin: 25,         // radians per second, visual only
} as const;

/**
 * Tip: the spike's approach, jump and timing, but the fingers push the ball softly over the block. It drops short,
 * behind the hands and in front of the defenders. A poor one hangs longer and goes deeper, which makes it easy to dig.
 */
export const TIP = {
  depth: { best: 2.1, worst: 4 }, // from the net
  angled: { x: 2.6, depth: 1.7 }, // a clean one toward a sideline
  // Meters above the contact. The best just clears a full block, so a low contact runs into the hands.
  rise: { best: 0.36, worst: 1.3 },
  lateDrop: 7,   // the worst late press sends the ball down this much faster (m/s), into the net
  deflection: 2, // how strongly an off-center ball glances off sideways
  spin: 3,       // radians per second, visual only
} as const;

/** The serves a player can choose from, in the order the key goes through them. */
export const SERVE_TYPES = ['standing', 'jumpFloat', 'topspin'] as const;
export type ServeType = (typeof SERVE_TYPES)[number];

/**
 * Serve: a standing float. The first press tosses the ball, the second hits it on the way down.
 * Quality is timing only, and where the server stands along the baseline is the aim.
 * Places are from the feet: `side` toward the hitting arm, `forward` toward the net.
 */
export const SERVE = {
  holdLimitSeconds: 8,  // in a match: after this long with the ball in hand it is tossed by itself
  showLimitSeconds: 3,  // the server sees the last part of it counting down

  start: { x: 1, behindLine: { standing: 0.75, jumpFloat: 1.9, topspin: 2.6 } },
  stepBack: { rate: 6, maxSpeed: 2.6 }, // after choosing another serve: per second and m/s, to where that one starts
  movementScale: 0.5, // along the baseline, with the ball in hand

  hold: { side: -0.1, forward: 0.42, height: 1.08 },
  release: { side: -0.08, forward: 0.44, height: 1.5 },
  // A topspin serve is tossed with the hitting hand: from low at the knees to far up in front.
  topspinHands: {
    hold: { side: 0.12, forward: 0.5, height: 0.76 },
    release: { side: 0.16, forward: 0.58, height: 1.82 },
    rate: 9, // per second: how quickly the ball goes there after choosing this serve
  },
  liftSeconds: 0.3,   // the hand carries the ball from hold to release
  tossHeight: 3.05,   // top of the toss. Higher = more time to judge it, but a faster ball to hit
  step: { from: 0.25, seconds: 0.34, distance: 0.3 }, // into the court, in seconds from the release
  contact: { side: 0.2, forward: 0.36, height: 2 },

  // What makes each serve its own. In each:
  // `timing`: lead = seconds between the press and the ball reaching the hand, as in RECEIVE. A press even earlier
  //   than tooEarly is ignored instead of wasting the toss. Between perfectFrom and perfectTo the hit is clean.
  //   Outside it, the serve starts to fail.
  // `perfect`: only this small part of the clean window makes a PERFECT serve (about 3 frames at 60 per second).
  // `floats`: how hard the swerve pushes (m/s^2) after a perfect hit and after any other clean one. 0 = flies straight.
  // `flightSeconds`: to the sand. A poor contact is a slow, easy ball. A flatter one than the net allows is slowed down.
  // `angle`: meters sideways that holding A or D at contact moves the landing.
  // `dip`: extra pull downward (m/s^2) from topspin, on top of gravity. It is what lets a fast ball come down inside.
  // `long`: the worst early press sends it this many meters too deep. 0 = an early press clips the tape instead.
  // `spin`: radians per second, visual only. A float hardly turns.
  shots: {
    standing: {
      timing: { tooLate: -0.06, perfectFrom: 0.02, perfectTo: 0.13, tooEarly: 0.32 },
      perfect: { from: 0.05, to: 0.1 },
      floats: { perfect: 10, clean: 0 },
      flightSeconds: { best: 1, worst: 1.35 },
      angle: 2.2,
      dip: 0,
      long: 0,
      spin: 0.5,
    },
    jumpFloat: {
      timing: { tooLate: -0.06, perfectFrom: 0.03, perfectTo: 0.12, tooEarly: 0.28 },
      perfect: { from: 0.05, to: 0.1 },
      floats: { perfect: 14, clean: 6 },
      flightSeconds: { best: 0.9, worst: 1.3 },
      angle: 2.6,
      dip: 0,
      long: 0,
      spin: 0.5,
    },
    topspin: {
      timing: { tooLate: -0.06, perfectFrom: 0.04, perfectTo: 0.11, tooEarly: 0.2 },
      perfect: { from: 0.055, to: 0.095 },
      floats: { perfect: 0, clean: 0 },
      flightSeconds: { best: 0.7, worst: 1.1 },
      angle: 3,
      dip: 8,
      long: 4,
      spin: 40,
    },
  },
  qualityAtTimingEdge: 0.25,
  bestWithoutPerfect: 0.85, // quality of a clean serve that is not perfect

  landingSpeedKept: 0.8, // after a jump serve: the body carries on into the court for a moment

  // The jump serves of the beach: a few steps and a low jump, because sand gives little back. The feet leave it behind
  // the line and come down in the court. The ball is meant to be hit at the top.
  jumps: {
    jumpFloat: {
      groundSeconds: 0.74,    // from the first press to takeoff, the lift of the ball included
      firstStep: { time: 0.5, distance: 0.34 }, // as in SPIKE
      takeoffBehindLine: 0.2,
      height: 0.5,
      forwardSpeed: 1.4,
      recoverySeconds: 0.25,  // the landing sinks into the sand
      press: null,            // the jump comes by itself
    },
    // A high toss, a longer run and a real jump, still lower than a spike's. The player presses for the jump.
    topspin: {
      groundSeconds: 1,
      firstStep: { time: 0.5, distance: 0.34 },
      takeoffBehindLine: 0.2,
      height: 0.8,
      forwardSpeed: 1.6,
      recoverySeconds: 0.3,
      press: {
        best: 0.13,      // the best press is this many seconds before the approach would leave the sand
        slowFrom: 0.17,  // without a press, the body starts slowing down this long before that...
        slowSeconds: 0.09, // ...softly, into a crouch that waits. More = softer
        push: 0.15,      // from the press to the feet leaving the sand, wherever the run-up is
        spare: 0.02,     // how much later than the approach alone the best press takes off
        early: 0.4,      // a press up to this long before the best one cuts the run-up short. Before that it does nothing
        landingMargin: 0.03, // but the jump is never so early that the ball only comes down after it
        airSpeed: { from: 0.6, to: 3 }, // m/s forward in the air: as much as it takes to get under the ball
        late: 0.2,       // this long after it, the chance is gone: only a small hop
        good: 0.1,       // either way: shown in green
        hopHeight: 0.12,
        lowDip: 0.5,     // share of the dip left when the ball is hit as low as from the sand. All of it at the full height
      },
    },
  },

  minSwingSeconds: 0.05,
  followThroughSeconds: 0.25,
  recoverySeconds: 0.1,

  // The swerve of a perfect serve: a push sideways that changes direction, so the place to receive it keeps
  // moving. Only sideways: its height and timing stay honest.
  float: {
    start: 0.12,         // seconds after the hit
    period: 0.8,         // seconds for the push to go one way and back
    sidelineMargin: 0.3, // meters: it never swerves out over the sideline by itself
  },

  // The shot: deep, and straight ahead unless a direction is held at contact.
  depth: 6.4,
  // An angled serve is never aimed closer to the sideline than the margin. The worst timing carries it this much
  // further, which can be out.
  angled: { sidelineMargin: 0.4, wide: 1.2 },
  netClearance: 0.2,
  // A press that is called EARLY clips the tape: the ball crosses the net this many meters too low to
  // clear it, aimed at this depth (which the tape then changes).
  graze: { overlap: 0.06, depth: 3 },
  lateDrop: 4,        // the worst late press sends the ball down this much faster (m/s), into the net
} as const;

/**
 * Block: hold to load the legs, let go to jump. How long it was held decides the height of the jump, and
 * the height at the moment the spike passes decides how much of the ball the hands cover.
 * With a full jump, the hands are high enough to stuff a good spike for about a third of a second.
 */
export const BLOCK = {
  maxStartDistance: 1.6, // from the net. Further back, the press does nothing
  netDistance: 0.45,     // the player ends up here, however far back they started
  pullRate: 8,           // per second: how eagerly they close in on it while loading...
  maxPullSpeed: 2,       // ...up to this speed
  movementScale: 0.35,   // sideways, while loading
  driftKept: 0.4,        // share of that sideways speed that carries into the jump

  // The hold, in seconds, and the share of the full jump height it gives.
  hold: { perfectFrom: 0.28, perfectTo: 0.48, tooLong: 1 },
  powerAtTap: 0.4,
  powerAtTooLong: 0.45,
  jumpHeight: 0.95,
  recoverySeconds: 0.2,

  // Where the hands meet the ball.
  reachHeight: 2.05, // fingertips above the feet
  reachOver: 0.15,   // the ball's center is this far on the other side of the net
  fullCover: 0.3,    // fingertips this far above the bottom of the ball (its whole height) cover it fully
  // Sideways, between the ball and the middle of the body. Narrow enough that a spike angled from the same
  // spot (SPIKE.angled) gets past, so lining up with the spiker only takes away the straight shot.
  perfectRadius: 0.2,
  maxReach: 0.55,

  // Well covered and centered: straight down on the attacker's side.
  stuff: { depth: { best: 1.7, worst: 3.2 }, seconds: { best: 0.28, worst: 0.5 } },
  // Fingertips only: a slow high ball on the blocker's own side. The less they cover, the deeper it goes.
  soft: { belowCoverage: 0.6, depth: { best: 2.6, worst: 5.5 }, apexRise: 1.5 },
  // Edge of the hands: glances off sideways, often out.
  wipe: { belowCentering: 0.45, sideways: { best: 1.8, worst: 3.6 }, depth: 3, apexRise: 0.5 },
  spin: 6, // radians per second, visual only
} as const;

/** One set. Every rally is a point. */
export const MATCH = {
  pointsToWin: 11,
  winBy: 2,
  pauseSeconds: 2, // from the point until everyone walks back into position
  skipAfterSeconds: 0.6, // a skip before this is ignored: it was a late press for the ball that just landed
  walkTimeoutSeconds: 12, // whoever is not in position this long after that is put there
  finalPauseSeconds: 4.5, // from the last point until the result screen
} as const;

/** The way back into position between rallies. */
export const WALK_BACK = {
  speed: 0.65,         // share of the top speed: an easy jog
  netYawDistance: 0.8, // meters before the spot where the player turns back to the net
  // One player fetches the ball and throws it to the server.
  fetch: {
    speed: 0.9,          // share of the top speed
    reach: 0.45,         // stops this far from the ball...
    minNetDistance: 0.7, // ...and from the net
    // The spectators throw back a ball that rolled in among them (see STAND in scenery.ts), to a player in front of them.
    stands: { x: 6.6, fromZ: -7.8, toZ: 0.8, waitAt: 6, apexHeight: 2 },
    reachDownSeconds: 0.28,
    pickUpSeconds: 0.35,
  },
  // In the player's hands, then the throw: the ball swings down and up, and leaves the hands at `release`.
  hold: { forward: 0.42, height: 1.05 },
  throw: {
    seconds: 0.34,
    release: { forward: 0.6, height: 1.7 },
    maxTurnOff: 0.15,    // radians from facing the server
    minNetDistance: 1.2, // steps back from the net before throwing over it
    arriveAfter: 0.15,   // seconds after the server is there
    apexHeight: 3.2,
    netClearance: 0.3,
    spin: 5,             // radians per second, visual only
    catchSeconds: 0.3,   // before it arrives, the hands of whoever catches it go up
  },
} as const;

/** The reactions after a point. */
export const CELEBRATION = {
  delay: { from: 0.08, to: 0.28 }, // seconds before a player reacts
  highFive: {
    chance: 0.65,
    maxGap: 4.5,        // meters between the winners. Further apart they would not meet in time
    standApart: 0.85,   // where they stop...
    slapGap: 1,         // ...and how close they have to be for the hands to go up
    arriveRate: 7,      // per second, like CPU.arriveRate
    contactAt: 0.24,    // seconds from the hands going up until they meet
    slapSeconds: 0.55,
    giveUpSeconds: 1.4, // the teammate ran off
    height: 1.72,
  },
} as const;

export const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** How well a CPU player reads the game and how exact its presses are. It never changes speed, reach or physics. */
export interface CpuSkill {
  // A hard hit changes the ball's direction too suddenly to read at once. A tip takes longest, because everyone is
  // braced for the hit: the main dial for how many tips are dug.
  reactionSeconds: { spike: number; tip: number; block: number };
  readError: number; // meters: how far off a spike's possible spot it may stand, either way. The main dial for how many it digs
  floatError: number; // meters: how far off it may judge a floating serve, either way. The main dial for how strong one is
  dipError: number;   // meters: how far off it may judge a topspin serve, sideways and in depth. The main dial for how strong one is
  block: {
    chance: number;      // otherwise it stays back and defends
    lineUpError: number; // meters, either way
    jumpError: number;   // seconds around the perfect jump. The main dial for how many spikes are stuffed
  };
  // Seconds a press can be off, either way.
  receiveError: number;
  diveError: number;
  // 0..1: the share of a dive's full reach it dares to go for. Beyond it the ball drops. The main dial for how many
  // far balls it saves with a dive.
  diveReach: number;
  swingError: number;
  shotSense: number; // how often it picks the most open shot, spike or tip, rather than a random spike
  serveError: number;
  // 0..1: how much it trusts what it has learned about the human's attacks (HABITS): where the blocker and the
  // defenders expect the spike, and how quickly a tip is read once tips are common.
  adapt: number;
  // 0..1: how often it looks at the block again just before it swings, and hits around it when its shot would go into
  // the hands. The main dial against a good blocker.
  blockRead: number;
  // 0..1: how much it trusts what it has learned about the human's block: which shot they take away from where. It
  // picks its set and its first idea of the shot with it.
  blockAdapt: number;
  serves: Record<ServeType, number>; // how often each serve, adding up to 1
  serveAngle: number; // 0..1: how often a serve goes toward a sideline rather than straight ahead
}

/** The opponents play at the chosen difficulty. The human's teammate is always medium. */
export const CPU_SKILL: Record<Difficulty, CpuSkill> = {
  easy: {
    reactionSeconds: { spike: 0.26, tip: 0.5, block: 0.28 },
    readError: 2.6,
    floatError: 1.8,
    dipError: 2.2,
    block: { chance: 0.5, lineUpError: 0.7, jumpError: 0.4 },
    receiveError: 0.12, // much more than this and it misses the receive altogether, so every serve is an ace
    diveError: 0.13,
    diveReach: 0.75,
    swingError: 0.13,
    shotSense: 0.2,
    serveError: 0.13,
    adapt: 0.25,
    blockRead: 0,
    blockAdapt: 0,
    serves: { standing: 1, jumpFloat: 0, topspin: 0 },
    serveAngle: 0,
  },
  medium: {
    reactionSeconds: { spike: 0.14, tip: 0.4, block: 0.18 },
    readError: 1.8,
    floatError: 1.5,
    dipError: 1.9,
    block: { chance: 0.85, lineUpError: 0.45, jumpError: 0.26 },
    receiveError: 0.1,
    diveError: 0.09,
    diveReach: 0.85,
    swingError: 0.07,
    shotSense: 0.5,
    serveError: 0.1, // about 1 in 12 goes into the net
    adapt: 0.5,
    blockRead: 0.15,
    blockAdapt: 0.2,
    serves: { standing: 0.7, jumpFloat: 0.3, topspin: 0 },
    serveAngle: 0.3,
  },
  hard: {
    reactionSeconds: { spike: 0.09, tip: 0.32, block: 0.12 },
    readError: 1.1,
    floatError: 1.2,
    dipError: 1.5,
    block: { chance: 0.95, lineUpError: 0.25, jumpError: 0.15 },
    receiveError: 0.05,
    diveError: 0.05,
    diveReach: 0.75, // as far as medium: hard already reads the spike better, so it gets to more balls anyway
    swingError: 0.03,
    shotSense: 0.7,
    serveError: 0.095,
    adapt: 0.8,
    blockRead: 0.35,
    blockAdapt: 0.5,
    serves: { standing: 0.3, jumpFloat: 0.4, topspin: 0.3 },
    serveAngle: 0.5,
  },
  // Reads the block as well as the ball. Its body is no better than anyone's.
  expert: {
    reactionSeconds: { spike: 0.07, tip: 0.26, block: 0.09 },
    readError: 0.8,
    floatError: 1,
    dipError: 1.2,
    block: { chance: 1, lineUpError: 0.18, jumpError: 0.11 },
    receiveError: 0.04,
    diveError: 0.04,
    diveReach: 0.8,
    swingError: 0.02,
    shotSense: 0.9,
    serveError: 0.085,
    adapt: 0.95,
    blockRead: 0.5,
    blockAdapt: 0.9,
    serves: { standing: 0.1, jumpFloat: 0.45, topspin: 0.45 },
    serveAngle: 0.7,
  },
};

/** CPU players of either team. They press the same commands as a person, so these only decide when and where.
 * What depends on the difficulty is in CPU_SKILL. */
export const CPU = {
  // Where it waits between balls. x is to the right, facing the net. The human starts there too.
  home: {
    setter: { x: 1, netDistance: 2.4 },
    spiker: { x: 0, netDistance: 5 },
  },
  arriveRate: 5,        // per second. Starts braking at top speed / this, in meters
  closeEnough: 0.06,    // stops this close to where it wants to be
  minIncomingSpeed: 0.2, // toward its baseline. Balls that only drop or leave are not for receiving

  // Who takes the first ball: the spiker, unless the setter got there first. A CPU setter only helps
  // out when the spiker cannot make it any more.
  claimRadius: 0.6,
  lungeReach: 0.6,      // counts as being there from this far away
  setMargin: 0.25,      // seconds. A CPU setter only picks sets the spiker can start the approach for with this to spare

  // Defense: while the other team's set is in the air, each defender moves to where a spike may land.
  defense: {
    commit: 0.5, // with several shots to cover alone: how far it leans from their middle toward a guess
  },
  // The block: the setter's job, unless the teammate is at the net already. It picks one shot to take away and
  // lines up with it as soon as the set leaves the hands, so a fast set to the side can outrun it.
  block: {
    netDistance: 0.9,   // where it waits
    lineUpRange: 0.8,   // does not jump when still this far from the spot
    hold: { aim: 0.38, error: 0.3 }, // how long it loads the legs. See BLOCK.hold
    spikeSeconds: 0.075, // from the hit until the ball passes the hands
  },
  // The dive, for a ball it cannot reach on its feet.
  dive: {
    standingReach: 0.75, // a ball this far off at its arrival is still received standing
    lead: 0.22,          // seconds before the ball is low that it aims to start
    hope: 0.3,           // meters: still tries for a ball this far out of reach
  },

  // Picking the shot, at the swing: the one that lands furthest from any opponent, and past the block.
  shot: {
    lookAgainSeconds: 0.1, // before the press for the hit: the last look at the block. Its shoulders then show the change
    tipWeight: 0.35, // a tip is slow, so it needs more open sand than a spike to be worth it
  },

  receiveLead: 0.09,    // seconds before the ball's arrival it aims to press. A late press would let the ball drop

  // The serve: walk to a spot along the baseline, then toss and hit.
  serve: {
    jumpError: 0.4,     // share of its serve error that its press for a topspin's jump is off by
    maxX: 2.8,          // a spot is picked up to this far from the middle
    holdSeconds: 1,     // at least this long with the ball in hand, so everyone can get ready
  },
} as const;

/** What the opponents remember about the human's attacks during a match. See Habits. */
export const HABITS = {
  memory: 0.85, // each new attack makes the older ones count this much less, so a change of habit is noticed
  prior: 1.5,   // pretend attacks per aim before anything is seen, so a couple of attacks are not a habit yet
} as const;

/** The tutorial's lessons. See Tutorial. */
export const TUTORIAL = {
  speedSteps: [0.5, 0.75, 1], // fast lessons need one success at each speed, in order
  // The CPU's serves in the tutorial: a clean hit a little late, never perfect, so they never float (which
  // would swerve a random way) and every fed serve and the demo rally go the same way each time.
  cpuServeLead: 0.04,
  // Game seconds before the serve comes down to dive height: "DIVE!" shows from `from` to `to`. In a headless run
  // of the lesson, a player who starts running 0.2 to 0.35 s after the serve reaches the ball by diving anywhere in
  // this window, and not by running alone.
  diveGo: { from: 0.4, to: 0.2 },
  // Seconds before the block's jump has to start: "Hold J" from holdAt, "Let go!" from letGoAt until lateBy after.
  blockCue: { holdAt: 0.45, letGoAt: 0.16, lateBy: 0.1 },
  digDepth: 5.7,     // m from the net: where the dig lesson's player stands, in front of the straight spike
  blockStart: 0.9,   // m from the net: where the block lesson's player stands
  feedSeconds: 0.8,  // game seconds into a try before a fed ball comes
  servedSpeed: 2,      // m/s toward the player: faster than any toss, so the ball has been served
  serveWaitSeconds: 3, // game seconds: a red server still holding the ball this long into a try is made to toss
  moveTargets: { count: 5, minDistance: 3, maxX: 3.2, nearZ: 1.3, farZ: 7.2 }, // m: the rings of the move lesson
  receiveDepth: 5.6, // m from the net: where the receive lesson starts, as in a real serve receive
  // A success slows down to slowScale (easing in over easeSeconds). A finished lesson then waits for Space and
  // fades to dark in fadeSeconds; the next lesson, or the menu, comes up out of the dark as fast.
  transition: { slowScale: 0.2, easeSeconds: 0.4, fadeSeconds: 0.5 },
  targetRadius: 0.6,  // m: how close to a ring on the sand counts as there
  // Real seconds a success, or the reason for a failure, is shown before the next try: at least success or fail,
  // and longer for a long message (extra + perChar per letter), so there is time to read it.
  messageSeconds: { success: 1.6, fail: 2.2, extra: 1, perChar: 0.045 },
  demoTimeScale: 0.7,  // the rally in the basics is a little slow...
  demoFreezeSeconds: 1.6, // ...and stops this long (real seconds) on each touch and on the point, to read the caption
  pointSeconds: 1,     // game seconds the point of that rally is shown before the rules
  // The dive lesson: serve and player this far from the middle (m), on opposite sides, far enough apart that
  // running alone comes up short. One speed for every try, since slow motion would let a runner get there.
  dive: { serveX: 2.8, playerX: 2.8, speed: 0.6, repeats: 2 },
  freeBall: {
    speed: 0.75,
    player: { x: 1.8, depth: 5.5 }, // m: where the player waits for the off ball (x mirrored on the other half)
    setter: { x: -1.2, depth: 2 },  // m: where the setter played it from
    apexHeight: 4.5,                // m: how high the off ball goes, which gives time to read it
    reactionSeconds: 0.1,           // NOW shows this much before the best moment, to react
  },
  angled: {
    speed: 0.75,       // the angled spike and the tip lessons
    aims: [-1, 1] as const, // left, then right
  },
  point: {
    speed: 0.8,   // the real rally at the end, a little slowed down
    maxTries: 3,  // after this many lost rallies the lesson ends anyway
  },
  // The set lesson: slowed down, one set asked for each try, from the start of left and slow to two of each key.
  setLesson: {
    speed: 0.5,
    backBy: 1.2, // m further from the net than the pass: one step to the yellow ring
    tries: [
      { position: 'left', tempo: 'slow' },
      { position: 'middle', tempo: 'slow' },
      { position: 'middle', tempo: 'medium' },
      { position: 'right', tempo: 'fast' },
    ] as const,
  },
  spike: {
    approachSlack: 0.15, // s: an approach started further off its best moment than this is named as the failure
    shortBy: 0.2,        // m: a takeoff this far short of its spot is named as the failure
    goWindow: 0.1,       // s around the best moment to start that the tempo lesson's label says "Go!"
    tempoSpeed: 0.75,    // game speed of the tempo lesson
    // The approach-spot lesson: one set to each place, each from a start far from its spot (m, from the middle and
    // the net). x is mirrored for the other half.
    offSpots: [
      { position: 'middle', x: 2.4, depth: 7 },
      { position: 'left', x: 2.6, depth: 6.5 },
      { position: 'right', x: -1.5, depth: 7.2 },
    ] as const,
  },
  zoom: {
    serveHeight: 2.2,  // m: the serve zoom centers on the server at this height, so the whole toss shows
    serveRadius: 2.2,
  },
} as const;

/** The CPU players in the tutorial never miss on purpose, so every fed ball and the demo rally are the same each time. */
export const TUTORIAL_CPU_SKILL: CpuSkill = {
  ...CPU_SKILL.medium,
  readError: 0,
  floatError: 0,
  dipError: 0,
  block: { chance: 0, lineUpError: 0, jumpError: 0 },
  receiveError: 0,
  diveError: 0,
  swingError: 0,
  shotSense: 1,
  serveError: 0,
  adapt: 0,
  blockRead: 0,
  blockAdapt: 0,
  serves: { standing: 1, jumpFloat: 0, topspin: 0 }, // the lessons are made for this one
  serveAngle: 0,
};

/** The tip lesson's blocker: always there, in line and in time. */
export const TUTORIAL_BLOCKER_SKILL: CpuSkill = { ...TUTORIAL_CPU_SKILL, block: { chance: 1, lineUpError: 0, jumpError: 0 } };
