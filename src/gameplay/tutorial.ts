import * as THREE from 'three';
import { GameClock } from '../core/gameClock';
import { BallState, BallTouch, CourtHalf, launchBall, resetBall } from '../physics/ballState';
import { BALL_RADIUS, GRAVITY, HALF_WIDTH } from '../world/constants';
import { BLOCK, CPU, DIVE, RECEIVE, SERVE, SET, SET_POSITIONS, SET_TEMPOS, SetPosition, SetTempo, TUTORIAL } from './actionConfig';
import { flightSeconds, velocityToArrive } from './launchSolver';
import { secondsToFallTo } from './ballPrediction';
import { homeOf, judgeRally } from './match';
import { ContactEvent, ContactVerdict, PlayerRole, PlayerState, placePlayer, setRole, sideSign } from './playerState';
import { startServe } from './serve';
import { Aim, aimOf, approachStart, availableSet, secondsSinceTakeoff, secondsUntilApproach, takeoffSpot } from './spike';

/** The coach who talks the player through the lessons. */
export const COACH_NAME = 'Coach Kai';

/** Everything a lesson may arrange. The human's team first, then the other team. */
export interface TutorialWorld {
  human: PlayerState;
  teammate: PlayerState;
  opponents: readonly [PlayerState, PlayerState];
  ball: BallState;
}

/** null = keep trying; 'done' = the lesson goal was reached; a string = what went wrong, in a few words. */
type Verdict = null | 'done' | string;

/** What to do right now, in a word or two, and whether this is the moment. */
export interface TimingCue {
  text: string;
  isGo: boolean;
}

/** Something for the camera to zoom in on. */
export interface Focus {
  point: THREE.Vector3;
  radius: number;
}

interface Lesson {
  name: string;
  /** What the coach says while the player tries. Keys are written in brackets, `[J]`, and shown as key caps. */
  text: string | ((tutorial: Tutorial) => string);
  /** Pages the coach says before the lesson starts, one per Space, while nothing moves. */
  intro?: readonly string[];
  /** Pages the coach says once the lesson is done. */
  outro?: readonly string[];
  /** The guide the text names, which pulses for a moment when the lesson (re)starts. */
  guide?: 'target' | 'serveRing';
  role?: PlayerRole;
  /** Successes needed when the lesson is not fast. Default 1. */
  repeats?: number;
  /** Said after each success but the last, about the next try. Default: how many are left, and the speed. */
  between?(tutorial: Tutorial): string;
  /** Instead of a message and a fresh try, goes straight on after each success but the last. */
  next?(world: TutorialWorld, tutorial: Tutorial): void;
  /** Fast lessons need a success at each of `TUTORIAL.speedSteps`, slow to full speed. Others need one. */
  isFast?: boolean;
  /** Game speed for a lesson that is not fast. Default 1. */
  speed?: number;
  /** Puts players and ball in place. Called at the start and again after every try. */
  setup(world: TutorialWorld, tutorial: Tutorial): void;
  judge(world: TutorialWorld, tutorial: Tutorial): Verdict;
  /** What the camera zooms in on right now, or null for the usual view. */
  focus?(world: TutorialWorld, tutorial: Tutorial): Focus | null;
  /** Brings the ball, once, a moment after the try begins. */
  feed?(world: TutorialWorld): void;
  /** Where a big arrow points right now, or null: the place to go to. Shown also while the player reads. */
  pointer?(world: TutorialWorld, tutorial: Tutorial): THREE.Vector3 | null;
  /** Not part of the full run: a short extra lesson, picked from the list. */
  isBonus?: boolean;
  /** Part of the quick start, the short run for players who already know volleyball. */
  isQuick?: boolean;
  /** The serve ring is green only in the perfect window, the one that floats. */
  wantsPerfectServe?: boolean;
  /** The player cannot move or press anything while this is true. */
  holdsPlayer?(world: TutorialWorld): boolean;
  /** Red's blocker blocks every time, in line with a straight spike. */
  redBlocks?: boolean;
  /** The word of praise for a success, instead of Perfect or Good, or null for those. */
  praise?(tutorial: Tutorial): string | null;
  /** Red plays with its real skill instead of the tutorial's faultless one. */
  playsForReal?: boolean;
  /** Hides the ring where the ball would land. */
  hidesLanding?: boolean;
  /** Shows the set and attack indicators (set choice, approach spot, shots). Off until a lesson is about them. */
  showsAttack?: boolean;
  /** When to press, for a timing that has no ring around the ball, or null. Shown above the player. */
  cue?(world: TutorialWorld, tutorial: Tutorial): TimingCue | null;
  /** The players the CPU runs right now, to feed a ball or show something. Everyone else waits. Default none. */
  cpus?(world: TutorialWorld, tutorial: Tutorial): readonly PlayerState[];
}

/** What went wrong with a pass, by its verdict. */
const PASS_FAULTS: Partial<Record<ContactVerdict, string>> = {
  early: 'Early: the pass dropped short. Press a little later.',
  late: 'Late: the pass went flat. Press a little sooner.',
  stretched: 'Off-center: it glanced off sideways. Stand right where the ball comes down.',
};

/** Close on the server until the hit, then back out to watch the ball fly. */
function focusOnServer({ human }: TutorialWorld, { serveFocus }: Tutorial): Focus | null {
  const { action } = human;
  if (action.kind !== 'serve' || action.swing?.hasHit) return null;
  serveFocus.set(human.position.x, TUTORIAL.zoom.serveHeight, human.position.z);
  return { point: serveFocus, radius: TUTORIAL.zoom.serveRadius };
}

/** Red's server serves, then stands still like everyone else. */
function redServes({ opponents }: TutorialWorld): readonly PlayerState[] {
  return opponents[0].action.kind === 'serve' ? [opponents[0]] : [];
}

/** Red passes to its setter, as if it had received a serve, so that it sets and attacks. */
function passToRedSetter({ opponents, ball }: TutorialWorld): void {
  passToSetter(opponents[0], ball);
}

/** A good pass from `passer` to its setter, as if it had received a serve. */
function passToSetter(passer: PlayerState, ball: BallState): void {
  const sign = sideSign(passer.half);
  const { x, height, netDistance } = RECEIVE.target;
  const from = { x: passer.position.x, y: RECEIVE.platform.height, z: passer.position.z };
  const to = { x: sign * x, y: height, z: sign * netDistance };
  resetBall(ball, from);
  launchBall(ball, velocityToArrive(from, to, flightSeconds(from.y, RECEIVE.apexHeight.best, to.y)));
  ball.lastTouch = { kind: 'receive', half: passer.half, by: passer, number: 1 };
}

/** Red sets and attacks; after the hit everyone on red stands still. */
function redAttacks({ opponents, ball }: TutorialWorld): readonly PlayerState[] {
  const touch = ball.lastTouch;
  return touch?.half === opponents[0].half && touch.kind !== 'spike' ? opponents : [];
}

/** A red attack that never came over, or went out: try again. */
function isRedAttackMiss({ human, ball }: TutorialWorld): boolean {
  const { landing, lastTouch } = ball;
  return landing !== null && lastTouch?.half !== human.half && (landing.half !== human.half || !landing.inBounds);
}

/**
 * The block's two moments, measured like the CPU blocker's: hold while the set comes down, let go so the jump
 * meets the spike. Both show a little early, to leave time to react.
 */
function blockCue({ human, ball }: TutorialWorld): TimingCue | null {
  const touch = ball.lastTouch;
  if (ball.landing !== null || touch === null || touch.half === human.half || touch.kind === 'spike') return null;
  if (human.action.kind !== 'free' && human.action.kind !== 'block') return null;
  if (human.action.kind === 'block' && human.action.phase !== 'load') return null;
  const untilHit = touch.kind === 'set' ? secondsToFallTo(ball, SET.target.height) : null;
  if (untilHit === null) return { text: 'Wait', isGo: false };
  const untilJump = untilHit + CPU.block.spikeSeconds - Math.sqrt((2 * BLOCK.jumpHeight) / GRAVITY);
  const { holdAt, letGoAt } = TUTORIAL.blockCue;
  if (untilJump > holdAt) return { text: 'Wait', isGo: false };
  if (untilJump > letGoAt) return { text: 'Hold [J]', isGo: false };
  return untilJump > -TUTORIAL.blockCue.lateBy ? { text: 'Let go!', isGo: true } : null;
}

/** Where a straight spike from a middle set comes down: the spot of the dig. */
function digSpot(half: CourtHalf): { x: number; z: number } {
  return { x: SET.target.x.middle, z: sideSign(half) * TUTORIAL.digDepth };
}

/** A red serve that never reached the human's side: try again. */
function isRedMiss({ human, ball }: TutorialWorld): boolean {
  return ball.landing !== null && ball.lastTouch?.kind === 'serve' && ball.landing.half !== human.half;
}

/** When to start the approach for each tempo, compared with the moment the ball leaves the setter's hands. */
const TEMPO_RULES: Record<SetTempo, string> = {
  slow: 'Slow set: start just after the setter sets.',
  medium: 'Medium set: start as the setter sets.',
  fast: 'Fast set: start just before the setter sets.',
};
const TEMPO_CUES: Record<SetTempo, string> = { slow: 'After the set', medium: 'With the set', fast: 'Before the set' };

const POSITION_WORDS: Record<SetPosition, string> = { left: 'to the left', middle: 'to the middle', right: 'to the right' };

const TIMES = ['', 'once', 'twice'];

/** Which keys make this set from the start of left and slow, spelled out. */
function setInstructions(position: SetPosition, tempo: SetTempo): string {
  const j = SET_POSITIONS.indexOf(position);
  const k = SET_TEMPOS.indexOf(tempo);
  if (j === 0 && k === 0) return 'Make a slow set to the left. Every pass starts there, so press nothing: just stand in the yellow ring.';
  const keys = [j > 0 ? `[J] ${TIMES[j]}` : null, k > 0 ? `[K] ${TIMES[k]}` : null].filter((each) => each !== null);
  return `Make a ${tempo} set ${POSITION_WORDS[position]}: press ${keys.join(' and ')} while the pass is in the air. Stand in the yellow ring.`;
}

/** While the player can choose: which key to press next for the set asked for, or that it is right. */
function setCue({ human }: TutorialWorld, { bluePosition, blueTempo }: Tutorial): TimingCue | null {
  const choice = human.setChoice;
  if (choice === null || choice.isFixed) return null;
  if (choice.position !== bluePosition) return { text: `[J] for ${bluePosition}`, isGo: false };
  if (choice.tempo !== blueTempo) return { text: `[K] for ${blueTempo}`, isGo: false };
  return { text: "That's it!", isGo: true };
}

/** Until the approach starts: the place to start it from, for the set blue's setter will make. */
function approachPointer({ human, ball }: TutorialWorld, { bluePosition }: Tutorial): THREE.Vector3 | null {
  if (human.action.kind !== 'free' || ball.landing !== null) return null;
  return approachStart(human, { position: bluePosition });
}

/** The player waits on the spiking line, the setter where the pass goes, and the ball aside until the pass. */
function setUpSpike(world: TutorialWorld, from?: { x: number; z: number }): void {
  const { human, teammate } = world;
  const sign = sideSign(human.half);
  const spot = from ?? approachStart(human, SET.basic);
  placePlayer(human, spot.x, spot.z);
  placePlayer(teammate, sign * RECEIVE.target.x, sign * RECEIVE.target.netDistance);
  putBallAside(world);
}

/** Notes how the player's approach started and whether a swing missed, for the reason of a failure. */
function watchSpike({ human, ball }: TutorialWorld, tutorial: Tutorial): void {
  const { action } = human;
  if (action.kind !== 'spike') return;
  if (tutorial.approach === null) {
    const choice = availableSet(human, ball);
    const wait = choice && secondsUntilApproach(human, ball, choice);
    tutorial.approach = {
      wait: (wait ?? 0) + action.elapsed, // the action is a frame old: back to the moment it started
      shortBy: action.takeoff.distanceTo(takeoffSpot(human, action)),
    };
  }
  if (action.swing !== null) tutorial.swing = action.swing.miss ?? 'hit';
}

/** Done when the player's spike lands in on the other side; otherwise the first thing that went wrong. */
function judgeSpike(world: TutorialWorld, tutorial: Tutorial): Verdict {
  watchSpike(world, tutorial);
  const { human, ball } = world;
  const { landing, lastTouch } = ball;
  if (landing === null || lastTouch === null) return null;
  const { approach, swing, lastContact } = tutorial;
  const when = tutorial.lesson.name === 'Tempo' ? TEMPO_RULES[tutorial.blueTempo] : 'Go when the spot on the sand turns green.';
  const { approachSlack, shortBy } = TUTORIAL.spike;
  if (lastTouch.by === human && lastTouch.kind === 'spike' && landing.half !== human.half && landing.inBounds) {
    // A late start still often reaches the ball, but lower: say so, so the rule is still learned.
    if (approach !== null && Math.abs(approach.wait) > approachSlack) {
      tutorial.note = `Your approach was a little ${approach.wait > 0 ? 'early' : 'late'}. ${when}`;
    }
    return 'done';
  }
  if (approach === null) return 'No approach. Press [J] when the spot on the sand turns green.';
  if (approach.shortBy > shortBy) return 'You started too far away and jumped short of the ball. Start under the arrow.';
  if (approach.wait > approachSlack) return `You started the approach too early. ${when}`;
  if (approach.wait < -approachSlack) return `You started the approach too late. ${when}`;
  const hitKey = tutorial.lesson.name === 'Tip' ? '[K]' : '[J]';
  if (swing === null) return `No hit. Press ${hitKey} in the air when the ring around the ball turns green.`;
  if (swing === 'early') return 'Swung too early and missed. Wait for the ring around the ball to turn green.';
  if (swing === 'late') return 'Swung too late and missed. Press as the ring turns green.';
  if (swing === 'reach') return 'The ball was out of reach. Start under the arrow, when it turns green.';
  if (lastContact?.verdict === 'early') return 'Early: the ball flew long. Hit a little later.';
  if (lastContact?.verdict === 'late') return 'Late: it went into the net. Hit a little sooner.';
  if (lastContact?.verdict === 'stretched') return 'Off-center: it glanced off sideways. Start under the arrow.';
  if (lastContact?.verdict === 'low') return 'Low contact: the jump was off. Start the approach when the spot turns green.';
  return 'Not quite. Again!';
}

/** In the tempo lesson: the rule for this set while waiting, then the moment to go. */
function tempoCue({ human, ball }: TutorialWorld, { blueTempo }: Tutorial): TimingCue | null {
  if (human.action.kind !== 'free') return null;
  const choice = availableSet(human, ball);
  const wait = choice && secondsUntilApproach(human, ball, choice);
  if (wait === null) return null;
  const { goWindow } = TUTORIAL.spike;
  if (wait > goWindow) return { text: TEMPO_CUES[blueTempo], isGo: false };
  return wait >= -goWindow ? { text: 'Go!', isGo: true } : null;
}

const TEAM_NAMES: Record<CourtHalf, string> = { human: 'Blue', ai: 'Red' };

/** The whole course, the quick start (only `isQuick` lessons), or a single lesson. */
export type TutorialRun = 'full' | 'quick' | 'one';

export const LESSONS: readonly Lesson[] = [
  {
    // First the whole game, so that every later lesson has a place in it.
    name: 'Basics',
    intro: [
      `Hi, I'm ${COACH_NAME}. Welcome to the beach! Before you touch the ball, let's see what this game is about.`,
      'Two teams of two, one net. The goal is simple: make the ball touch the sand on the other side, inside the lines.',
      'Your team may touch the ball up to three times to send it back. Usually that is a pass, a set and a spike.',
      "Let's watch one short rally. It stops for a moment at every touch. Just follow the ball.",
    ],
    text: "Watch the ball. I'll tell you what each touch is.",
    outro: [
      "That's a rally! Whoever lets the ball land on their side, or plays it out or into the net, gives away the point.",
      'Every rally is a point. First to 11 wins, but you have to be two points ahead.',
      "At the net, a jump with raised hands can block a spike. A block isn't one of the three touches.",
      "You're blue, with a CPU teammate. Your turn now, starting with the serve!",
    ],
    speed: TUTORIAL.demoTimeScale,
    setup({ human, teammate, opponents, ball }, tutorial) {
      tutorial.isDemo = true;
      // Red serves straight at blue's spiker, so blue shows the pass, the set and the spike. The CPU players
      // make no errors in the tutorial, so it is the same rally every time.
      startServe(opponents[0], ball);
      tutorial.redServeX = homeOf(human.role === 'spiker' ? human : teammate).x;
    },
    judge: followDemo,
    // Red only serves and then stands still, so the rally stays short.
    cpus: ({ human, teammate, opponents, ball }, { isDemo }) => {
      if (!isDemo) return [];
      return ball.lastTouch?.half === 'human' ? [human, teammate] : [human, teammate, ...opponents];
    },
  },
  {
    name: 'Serve',
    isQuick: true,
    intro: [
      'Every rally starts with a serve, from behind the back line of your half.',
      "The serve is about timing. We start in slow motion and speed up with every good serve. I'll zoom in on you.",
    ],
    text: 'Press [J] to toss. Press [J] again when the ring around the ball turns green. Walk with [A] [D] to aim, or hold one as you hit to angle the serve.',
    guide: 'serveRing',
    isFast: true,
    setup({ human, ball }) {
      startServe(human, ball);
    },
    judge({ human, ball }, { lastContact }) {
      const { landing, lastTouch } = ball;
      if (landing === null || lastTouch?.by !== human || lastTouch.kind !== 'serve') return null;
      if (landing.half !== human.half && landing.inBounds) return 'done';
      if (!landing.inBounds && landing.half !== human.half) return 'Out. Stand more toward the middle.';
      if (lastContact === null) return 'No hit. Press [J] again as the ball comes down.';
      if (lastContact.verdict === 'early') return 'Early: it caught the tape. Hit a little later.';
      return 'Late: it went into the net. Hit a little sooner.';
    },
    focus: focusOnServer,
  },
  {
    // Every rally after the serve starts with getting into place.
    name: 'Move',
    text: 'After the serve, get ready to receive. Walk to each ring with [W] [A] [S] [D].',
    guide: 'target',
    repeats: TUTORIAL.moveTargets.count,
    setup(world, tutorial) {
      putBallAside(world);
      tutorial.target = pickTarget(world.human);
    },
    // The next ring right away, from wherever the player stands.
    next({ human }, tutorial) {
      tutorial.target = pickTarget(human);
    },
    judge({ human }, { target }) {
      if (target === null) return null;
      const dx = human.position.x - target.x;
      const dz = human.position.z - target.z;
      return Math.hypot(dx, dz) < TUTORIAL.targetRadius ? 'done' : null;
    },
  },
  {
    name: 'Receive',
    isQuick: true,
    intro: [
      'When the other team serves, you receive: a low pass with your forearms, high up to your setter.',
      'The ring on the sand shows where the ball would land. Receive it just in front of the ring: press [Space] as it arrives.',
    ],
    text: "You're in the right place. Press [Space] when the ring around the ball turns green.",
    isFast: true,
    setup({ human, teammate, opponents, ball }, tutorial) {
      startServe(opponents[0], ball);
      // At the back, where a serve is received, and straight in line with the server.
      const sign = sideSign(human.half);
      placePlayer(human, homeOf(human).x, sign * TUTORIAL.receiveDepth);
      placePlayer(teammate, -Math.sign(homeOf(human).x || 1) * 2, sign * 1.5); // out of the way, at the net
      tutorial.redServeX = homeOf(human).x;
    },
    cpus: redServes,
    judge(world, { lastContact }) {
      if (lastContact?.kind === 'receive') {
        if (lastContact.verdict === 'perfect' || lastContact.verdict === 'good') return 'done';
        return PASS_FAULTS[lastContact.verdict] ?? 'Not quite. Again!';
      }
      if (world.ball.landing === null) return null;
      if (isRedMiss(world)) return 'Red missed that one. Here it comes again.';
      return 'The ball got past you. Stand just in front of the ring and press [Space] when it turns green.';
    },
  },
  {
    // The setter's choice is quick, so this goes slowly: one set at a time, each with its keys spelled out.
    name: 'Set',
    intro: [
      "Now you're the setter: the second touch. Your teammate passes to you, and you set the ball up for their spike.",
      'The set itself is automatic: stand in the yellow ring under the pass and your hands do the rest.',
      'Your job is to choose the set while the pass is in the air. [J] changes where it goes: left, middle, right. [K] changes how fast: slow, medium, fast.',
      'Every pass starts at left and slow. Each press moves one step, and after the last it goes around to the first again. The panel and the label beside you show your choice.',
      "It has to be quick, so we start in slow motion. Each time I'll tell you which set to make.",
    ],
    text: ({ bluePosition, blueTempo }) => setInstructions(bluePosition, blueTempo),
    outro: [
      'In a game you choose the set yourself: one your spiker can reach in time, and one the blockers do not expect.',
    ],
    role: 'setter',
    showsAttack: true,
    repeats: TUTORIAL.setLesson.tries.length,
    speed: TUTORIAL.setLesson.speed,
    between: ({ successes }) => {
      const { position, tempo } = TUTORIAL.setLesson.tries[successes];
      return `Next: a ${tempo} set ${POSITION_WORDS[position]}.`;
    },
    setup(world, tutorial) {
      const { tries, backBy } = TUTORIAL.setLesson;
      const { position, tempo } = tries[Math.min(tutorial.successes, tries.length - 1)];
      tutorial.bluePosition = position; // the set the player is asked for
      tutorial.blueTempo = tempo;
      const { human } = world;
      const sign = sideSign(human.half);
      placePlayer(human, sign * RECEIVE.target.x, sign * (RECEIVE.target.netDistance + backBy)); // a step from the pass
      putBallAside(world);
    },
    feed: ({ teammate, ball }) => passToSetter(teammate, ball),
    cpus: ({ teammate }) => [teammate],
    cue: setCue,
    judge({ human, ball }, { lastContact, bluePosition, blueTempo }) {
      if (lastContact?.kind === 'set') {
        const made = human.lastSet?.choice;
        if (made && (made.position !== bluePosition || made.tempo !== blueTempo)) {
          return `That was a ${made.tempo} set ${POSITION_WORDS[made.position]}. Watch the label beside you while you press.`;
        }
        // The right set: watch the spiker hit it before going on.
        return ball.landing === null ? null : 'done';
      }
      if (ball.landing === null || ball.lastTouch === null) return null;
      return 'The pass came down without a set. Stand in the yellow ring, and the set happens by itself.';
    },
  },
  {
    name: 'Spike',
    isQuick: true,
    intro: [
      "Now the attack. You're the spiker: your setter puts the ball up near the net, you jump and hit it over.",
      'Two presses. The first [J] starts your run-up, the approach. The second [J], in the air, hits the ball.',
    ],
    text: 'The arrow shows where to start. Press [J] when the spot under it turns green, then [J] again when the ring around the ball turns green.',
    role: 'spiker',
    pointer: approachPointer,
    showsAttack: true,
    isFast: true,
    setup: (world) => setUpSpike(world),
    feed: ({ human, ball }) => passToSetter(human, ball),
    cpus: ({ teammate }) => [teammate],
    judge: judgeSpike,
  },
  {
    name: 'Approach spot',
    intro: [
      'Where you start matters as much as when. Start too far away and you still jump on time, but short of the ball.',
      'Each set has its own best place to start: to the left, middle or right. The arrow shows it. Get there early, then wait for the spot to turn green.',
    ],
    text: ({ bluePosition }) =>
      `This set goes ${POSITION_WORDS[bluePosition]}. Walk to the arrow and wait. Then [J] when the spot turns green, and [J] again to hit.`,
    role: 'spiker',
    showsAttack: true,
    pointer: approachPointer,
    repeats: TUTORIAL.spike.offSpots.length,
    between: ({ successes }) => `Next: a set ${POSITION_WORDS[TUTORIAL.spike.offSpots[successes].position]}.`,
    setup(world, tutorial) {
      // Each try a set to another place, from a start far from its spot.
      const { offSpots } = TUTORIAL.spike;
      const { position, x, depth } = offSpots[Math.min(tutorial.successes, offSpots.length - 1)];
      tutorial.bluePosition = position;
      const sign = sideSign(world.human.half);
      setUpSpike(world, { x: sign * x, z: sign * depth });
    },
    feed: ({ human, ball }) => passToSetter(human, ball),
    cpus: ({ teammate }) => [teammate],
    judge: judgeSpike,
  },
  {
    name: 'Tempo',
    intro: [
      'The setter can set at three speeds, called tempos. The faster the set, the earlier you start your approach.',
      'Slow set (3rd tempo): start just after the setter sets. Medium (2nd tempo): start as the setter sets. Fast (1st tempo): start just before the setter sets.',
      'Watch the setter, not only the spot. One of each, slow to fast.',
    ],
    text: (tutorial) => `${TEMPO_RULES[tutorial.blueTempo]} Then [J] again to hit.`,
    role: 'spiker',
    showsAttack: true,
    repeats: SET_TEMPOS.length,
    speed: TUTORIAL.spike.tempoSpeed,
    between: (tutorial) => `Next: a ${SET_TEMPOS[tutorial.successes]} set.`,
    setup(world, tutorial) {
      tutorial.blueTempo = SET_TEMPOS[Math.min(tutorial.successes, SET_TEMPOS.length - 1)];
      setUpSpike(world);
    },
    feed: ({ human, ball }) => passToSetter(human, ball),
    cpus: ({ teammate }) => [teammate],
    cue: tempoCue,
    judge: judgeSpike,
  },
  {
    name: 'Block',
    isQuick: true,
    intro: [
      'Now red attacks. The first defence is at the net: jump with your hands up and the spike bounces straight back. That is a block.',
      'Hold [J] to crouch, let go to jump. The label above you says when.',
    ],
    text: 'When it says HOLD, hold [J]. When it says LET GO, let go.',
    isFast: true,
    setup(world, tutorial) {
      const { human, teammate } = world;
      const sign = sideSign(human.half);
      placePlayer(human, SET.target.x.middle, sign * TUTORIAL.blockStart); // at the net, in line with the spike
      placePlayer(teammate, -2.5, sign * 6);
      putBallAside(world);
      tutorial.redShot = { isTip: false, aim: 0 };
    },
    feed: passToRedSetter,
    cpus: redAttacks,
    cue: blockCue,
    judge(world, { lastContact }) {
      if (lastContact?.kind === 'block') return 'done';
      if (world.ball.landing === null || world.ball.lastTouch === null) return null; // nothing played yet
      if (isRedAttackMiss(world)) return 'Red missed that one. Here it comes again.';
      return 'It got past your hands. Hold [J] on HOLD, and let go on LET GO.';
    },
  },
  {
    name: 'Dig',
    intro: [
      'A spike that gets past the block must be saved behind it. That is a dig: the same pass as a receive, only much faster.',
      "I've put you where the spike will go. Watch the ring around the ball, and press [Space] when it turns green.",
    ],
    text: "Stay where you are. Press [Space] when the ring around the ball turns green.",
    isFast: true,
    setup(world, tutorial) {
      const { human, teammate } = world;
      const spot = digSpot(human.half);
      placePlayer(human, spot.x, spot.z);
      placePlayer(teammate, -2.5, sideSign(human.half) * 6); // out of the spike's way
      putBallAside(world);
      tutorial.redShot = { isTip: false, aim: 0 }; // straight, at the player
    },
    feed: passToRedSetter,
    cpus: redAttacks,
    judge(world, { lastContact }) {
      if (lastContact?.kind === 'receive') return 'done'; // any dig that keeps the ball up
      if (world.ball.landing === null || world.ball.lastTouch === null) return null; // nothing played yet
      if (isRedAttackMiss(world)) return 'Red missed that one. Here it comes again.';
      return 'It got past you. Press [Space] as soon as the ring turns green.';
    },
  },
  {
    name: 'Dive',
    intro: [
      "Some balls come down too far away to reach standing. Then you dive.",
      'Run toward the ball and press [L]. The faster you run, the further you fly.',
    ],
    text: 'Wait for the serve. When it says RUN, run to the yellow ring. When it says DIVE, press [L].',
    hidesLanding: true, // the yellow ring is the place to go; where it would land only confuses
    guide: 'target',
    cue: diveCue,
    // Everyone starts running at the same moment, the serve, so the ball is out of reach without a dive.
    holdsPlayer: (world) => untilDiveHeight(world) === null && world.ball.landing === null,
    speed: TUTORIAL.dive.speed,
    repeats: TUTORIAL.dive.repeats,
    setup({ human, teammate, opponents, ball }, tutorial) {
      startServe(opponents[0], ball);
      // The serve comes down well to one side of the player, and the teammate is out of the way at the net.
      const side = Math.sign(homeOf(human).x) || 1;
      const sign = sideSign(human.half);
      tutorial.redServeX = -side * TUTORIAL.dive.serveX;
      placePlayer(human, side * TUTORIAL.dive.playerX, sign * SERVE.depth);
      placePlayer(teammate, -side * 2, sign * 1.5);
    },
    cpus: redServes,
    judge(world, tutorial) {
      const { lastContact, lastContactWasDive } = tutorial;
      // The ring shows where the ball comes down to the height of the dive: the place to dive to.
      const time = untilDiveHeight(world);
      if (time !== null) {
        const { position, velocity } = world.ball;
        tutorial.target = new THREE.Vector3(position.x + velocity.x * time, 0, position.z + velocity.z * time);
      } else if (world.ball.landing !== null) {
        tutorial.target = null;
      }
      if (lastContact?.kind === 'receive') {
        // The ball is set up to be out of reach standing, so this is rare: still, the lesson is the dive.
        return lastContactWasDive ? 'done' : 'You got there standing this time. Now dive for it: press [L] when it says DIVE.';
      }
      if (world.ball.landing === null) return null;
      if (isRedMiss(world)) return 'Red missed that one. Here it comes again.';
      return 'Too far. Start running sooner, then press [L] to dive at it.';
    },
  },
  {
    name: 'Free ball',
    intro: [
      'Sometimes the first two touches go wrong and nobody can spike. Then the third touch just sends the ball over: a free ball.',
      'It is high and easy, so the other team gets a gift. But it keeps the rally alive. Play it like a receive, with [Space].',
    ],
    text: "Your setter's ball went off. It's the third touch: press [Space] when the label says NOW to send it over.",
    role: 'spiker',
    speed: TUTORIAL.freeBall.speed,
    cue: freeBallCue,
    setup(world) {
      const { human, teammate } = world;
      const sign = sideSign(human.half);
      const { player, setter } = TUTORIAL.freeBall;
      placePlayer(human, sign * player.x, sign * player.depth);
      placePlayer(teammate, sign * setter.x, sign * setter.depth);
      putBallAside(world);
    },
    feed: badSecondTouch,
    judge({ human, ball }, { lastContact }) {
      if (ball.landing === null || ball.lastTouch === null) return null;
      if (lastContact?.kind === 'receive') {
        return ball.landing.half !== human.half ? 'done' : 'It did not get over. Press [Space] when the label says NOW.';
      }
      return 'The ball dropped. Stay under it and press [Space] when the label says NOW.';
    },
  },
  {
    // Everything together: red serves and everyone plays for real, a little slowed down.
    name: 'Play a point',
    isQuick: true,
    intro: [
      "Last one: a real rally. Red serves, everyone plays for real, and all your guides stay on. You're the spiker.",
      'Receive, let your setter set, attack, defend. Win the point!',
    ],
    text: 'Win the point! Receive with [Space], attack with [J], block with [J] at the net.',
    outro: [
      "That's the whole game! Pick your role and play a match from the start screen. Good luck on the sand!",
      'When you want more, the Tutorial menu now has bonus lessons: the float serve, the angled spike and the tip.',
    ],
    role: 'spiker',
    playsForReal: true,
    showsAttack: true,
    speed: TUTORIAL.point.speed,
    setup({ opponents, ball }) {
      startServe(opponents[0], ball);
    },
    cpus: ({ teammate, opponents }) => [teammate, ...opponents],
    judge({ ball }, tutorial) {
      if (ball.landing === null) return null;
      const point = judgeRally(ball);
      if (point?.winner === 'human') return 'done';
      // Not forever: after a few lost rallies the lesson ends anyway.
      if (tutorial.failures + 1 >= TUTORIAL.point.maxTries) {
        tutorial.note = 'Red won that one, but that was a real rally. Well played!';
        return 'done';
      }
      return `${point ? point.reason : 'The ball is down'}: red wins this one. Again!`;
    },
  },
  {
    name: 'Float serve',
    isBonus: true,
    intro: [
      'A perfectly timed serve floats: it swerves sideways in the air, and the receiver has to guess where it goes.',
      'The window is much smaller than for a clean serve. The ring turns green only for a perfect one.',
    ],
    text: 'Press [J] to toss. Press [J] again exactly when the ring turns green.',
    guide: 'serveRing',
    isFast: true,
    wantsPerfectServe: true,
    setup({ human, ball }) {
      startServe(human, ball);
    },
    focus: focusOnServer,
    judge({ human, ball }, { lastContact }) {
      const { landing, lastTouch } = ball;
      if (landing === null || lastTouch?.by !== human || lastTouch.kind !== 'serve') return null;
      const isIn = landing.half !== human.half && landing.inBounds;
      if (isIn && lastContact?.verdict === 'perfect') return 'done';
      if (isIn) return 'Clean, but not perfect, so it flew straight. Hit right when the ring turns green.';
      if (lastContact === null) return 'No hit. Press [J] again as the ball comes down.';
      if (lastContact.verdict === 'early') return 'Early: it caught the tape. Hit a little later.';
      if (lastContact.verdict === 'late') return 'Late: it went into the net. Hit a little sooner.';
      return 'Out. Stand more toward the middle.';
    },
  },
  {
    name: 'Angled spike',
    isBonus: true,
    intro: [
      "A blocker at the net guesses where you will hit. If you always hit straight, they will stop you.",
      'Hold [A] or [D] while you hit, and the spike goes toward that sideline instead of straight ahead.',
    ],
    text: ({ wantedAim }) =>
      `Hit it to the ${wantedAim < 0 ? 'left: hold [A]' : 'right: hold [D]'} while you press the second [J]. Start under the arrow.`,
    role: 'spiker',
    showsAttack: true,
    pointer: approachPointer,
    repeats: TUTORIAL.angled.aims.length,
    speed: TUTORIAL.angled.speed,
    between: ({ successes }) => `Next: to the ${TUTORIAL.angled.aims[successes] < 0 ? 'left' : 'right'}.`,
    setup(world, tutorial) {
      const { aims } = TUTORIAL.angled;
      tutorial.wantedAim = aims[Math.min(tutorial.successes, aims.length - 1)];
      setUpSpike(world);
      standRedBlocker(world);
    },
    feed: ({ human, ball }) => passToSetter(human, ball),
    cpus: ({ teammate }) => [teammate],
    cue: aimCue,
    judge(world, tutorial) {
      const verdict = judgeSpike(world, tutorial);
      if (verdict !== 'done' || tutorial.lastAim === tutorial.wantedAim) return verdict;
      const key = tutorial.wantedAim < 0 ? '[A]' : '[D]';
      return `That went ${tutorial.lastAim === 0 ? 'straight' : 'the other way'}. Hold ${key} as you hit.`;
    },
  },
  {
    name: 'Tip',
    isBonus: true,
    intro: [
      "This time red's blocker jumps with you, hands up right where a straight spike goes. A hard hit runs straight into them.",
      "The answer is a tip: the same approach and jump, but in the air press [K] instead of the second [J]. The fingers push the ball softly over the hands, and it drops short.",
      "First spike hard and see what the block does. Then tip over it.",
    ],
    text: ({ successes }) =>
      successes === 0
        ? 'Spike it hard: [J] to start, [J] in the air when the ring turns green. Watch the block.'
        : 'Now tip it: [J] to start, then [K] in the air when the ring turns green.',
    role: 'spiker',
    showsAttack: true,
    pointer: approachPointer,
    speed: TUTORIAL.angled.speed,
    repeats: 2,
    redBlocks: true,
    between: () => 'That is what a block does to a hard spike. Next: tip over it with [K].',
    praise: ({ successes, lastContact }) => (successes === 1 && lastContact?.kind === 'spike' ? 'Stuffed!' : null),
    setup(world) {
      setUpSpike(world);
      standRedBlocker(world);
    },
    feed: ({ human, ball }) => passToSetter(human, ball),
    // The blocker plays until the hit, then stands, so it never chases the tip.
    cpus: ({ teammate, opponents, ball }) => (ball.lastTouch?.kind === 'spike' || ball.lastTouch?.kind === 'block' ? [teammate] : [teammate, opponents[1]]),
    judge(world, tutorial) {
      const { ball } = world;
      const isBlocked = ball.lastTouch?.kind === 'block';
      if (tutorial.successes === 0) {
        // The example: a hard spike, which the block stops.
        if (ball.landing === null) return null;
        if (isBlocked && tutorial.lastContact?.kind === 'spike') return 'done';
        if (tutorial.lastContact?.kind === 'tip') return 'That was already a tip! First spike hard with [J], to see the block.';
        if (tutorial.lastContact?.kind === 'spike' && !isBlocked) return 'That one got past the hands, but most do not. Spike again and watch the block.';
      }
      const verdict = judgeSpike(world, tutorial);
      if (isBlocked && ball.landing !== null) {
        return tutorial.lastContact?.kind === 'tip'
          ? 'The tip hit the hands. Press [K] right when the ring turns green.'
          : 'Blocked! A hard hit goes into the hands. Press [K] in the air to tip over them.';
      }
      if (verdict !== 'done' || tutorial.lastContact?.kind === 'tip') return verdict;
      return 'That was a hard hit. In the air, press [K] instead of [J] for the tip.';
    },
  },
];

/** Red's blocker waits at the net in front of the middle set, to show what the angle and the tip go around. */
function standRedBlocker({ opponents }: TutorialWorld): void {
  const blocker = opponents[1];
  placePlayer(blocker, SET.target.x.middle, sideSign(blocker.half) * TUTORIAL.blockStart);
}

/** In the air: which way to hold, until it is held. */
function aimCue({ human }: TutorialWorld, { wantedAim }: Tutorial): TimingCue | null {
  const { action } = human;
  if (action.kind !== 'spike' || secondsSinceTakeoff(action) < 0 || action.swing?.hasHit) return null;
  if (aimOf(human) === wantedAim) return { text: wantedAim < 0 ? 'Left ✓' : 'Right ✓', isGo: true };
  return { text: wantedAim < 0 ? 'Hold [A]' : 'Hold [D]', isGo: false };
}

/** The setter's second touch goes off toward the back, so the player has to play the third over the net. */
function badSecondTouch({ human, teammate, ball }: TutorialWorld): void {
  const from = { x: teammate.position.x, y: RECEIVE.platform.height, z: teammate.position.z };
  const to = { x: human.position.x, y: RECEIVE.platform.height, z: human.position.z };
  resetBall(ball, from);
  launchBall(ball, velocityToArrive(from, to, flightSeconds(from.y, TUTORIAL.freeBall.apexHeight, to.y)));
  ball.lastTouch = { kind: 'receive', half: teammate.half, by: teammate, number: 2 };
}

/** The receive's moment for the third touch: wait while it is high, NOW while a press plays it well. */
function freeBallCue({ human, ball }: TutorialWorld): TimingCue | null {
  const touch = ball.lastTouch;
  if (human.action.kind !== 'free' || ball.landing !== null || touch?.half !== human.half || touch.number !== 2) return null;
  if (ball.velocity.y > 0) return { text: 'Wait', isGo: false };
  const lead = secondsToFallTo(ball, RECEIVE.platform.height);
  if (lead === null) return null;
  const { perfectFrom, perfectTo } = RECEIVE.timing;
  if (lead > perfectTo + TUTORIAL.freeBall.reactionSeconds) return { text: 'Wait', isGo: false };
  return lead >= perfectFrom ? { text: 'Now!', isGo: true } : null;
}

/**
 * Captions each touch of the demo rally and then the point, and holds the picture still for a moment on each,
 * so there is time to read. Red only serves, so the rally stays short: pass, set, spike, point.
 */
function followDemo({ ball }: TutorialWorld, tutorial: Tutorial): Verdict {
  const touch = ball.lastTouch;
  if (touch !== null && touch !== tutorial.seenTouch) {
    tutorial.caption = describeTouch(touch, tutorial.seenTouch);
    // The serve's touch is made when the server takes the ball, so there is nothing to stop on yet.
    if (tutorial.seenTouch !== null) tutorial.freeze(TUTORIAL.demoFreezeSeconds);
    tutorial.seenTouch = touch;
  }
  if (ball.landing === null) return null;
  if (tutorial.pointAt === null) {
    const point = judgeRally(ball);
    tutorial.caption = point ? `${point.reason}: point for ${TEAM_NAMES[point.winner]}.` : null;
    tutorial.pointAt = tutorial.timer;
    tutorial.freeze(TUTORIAL.demoFreezeSeconds);
  }
  return tutorial.timer - tutorial.pointAt < TUTORIAL.pointSeconds ? null : 'done';
}

function describeTouch(touch: BallTouch, previous: BallTouch | null): string {
  const team = TEAM_NAMES[touch.half];
  if (touch.kind === 'serve') return `${team} serves. The rally starts.`;
  if (touch.kind === 'block') return `${team} blocks at the net. A block isn't one of the three touches.`;
  let what = 'a pass, up to the setter';
  if (touch.kind === 'set') what = 'the set, up near the net for the spiker';
  else if (touch.kind === 'spike') what = touch.isTip ? 'a tip, softly over the block' : 'the spike, hard over the net';
  else if (touch.number === 3) what = 'a free ball, just over the net';
  else if (previous?.kind === 'spike' && previous.half !== touch.half) what = 'a dig, saving the spike';
  return `${team}, touch ${touch.number} of 3: ${what}.`;
}

/** Seconds until red's serve comes down to the height of an outstretched dive, or null before it is served. */
function untilDiveHeight({ human, ball }: TutorialWorld): number | null {
  const { lastTouch } = ball;
  if (ball.phase !== 'inFlight' || ball.landing !== null) return null;
  if (lastTouch?.kind !== 'serve' || lastTouch.half === human.half) return null;
  if (ball.velocity.z * sideSign(human.half) < TUTORIAL.servedSpeed) return null; // still being tossed: not served yet
  return secondsToFallTo(ball, DIVE.platform.full.height);
}

/**
 * Run while the ball is still high, dive while a dive started now reaches it. The window was found by trying
 * presses at each moment in a headless run of this lesson.
 */
function diveCue(world: TutorialWorld): TimingCue | null {
  const time = untilDiveHeight(world);
  if (time === null) return world.ball.landing === null ? { text: 'Wait', isGo: false } : null; // held until the serve
  if (world.human.action.kind !== 'free') return null;
  const { from, to } = TUTORIAL.diveGo;
  if (time > from) return { text: 'Run!', isGo: false };
  return time >= to ? { text: 'Dive!', isGo: true } : null;
}

/** A random ring in the player's half, far enough away to need a few steps. */
function pickTarget(player: PlayerState): THREE.Vector3 {
  const { minDistance, maxX, nearZ, farZ } = TUTORIAL.moveTargets;
  const sign = sideSign(player.half);
  const target = new THREE.Vector3();
  for (let tries = 0; tries < 20; tries += 1) {
    target.set((Math.random() * 2 - 1) * maxX, 0, sign * (nearZ + Math.random() * (farZ - nearZ)));
    if (Math.hypot(target.x - player.position.x, target.z - player.position.z) >= minDistance) break;
  }
  return target;
}

function placeHome({ human, teammate, opponents }: TutorialWorld): void {
  for (const player of [human, teammate, ...opponents]) {
    const { x, z } = homeOf(player);
    placePlayer(player, x, z);
  }
}

/** The ball waits beside the court, out of the way. */
function putBallAside({ human, ball }: TutorialWorld): void {
  resetBall(ball, { x: HALF_WIDTH + 1.5, y: BALL_RADIUS, z: sideSign(human.half) * 2 });
}

/**
 * Runs the lessons one after another. A lesson may begin and end with pages the coach says. In between, it ends
 * after one success; a failure says why and sets up the same ball again. It only arranges the court and judges,
 * the game plays as usual.
 */
export class Tutorial {
  lessonIndex = 0;
  /** What happened on the last try, shown below the instructions. Null while trying. */
  message: string | null = null;
  isSuccess = false;
  /** The game is over: back to the menu. */
  isFinished = false;
  /** Seconds since the guide named by the lesson was last shown. */
  guideAge = 0;
  /** A remark a lesson adds to its praise for this try, or null. */
  note: string | null = null;
  /** How dark the screen is, 0..1: the end of a lesson fades out and the next one fades in. */
  fade = 0;
  private successAge = 0; // real seconds since the last success
  private successSpeed = 1; // the game speed when it happened
  /** The shot red's spiker always plays, or null for its own choice. */
  redShot: { isTip: boolean; aim: -1 | 0 | 1 } | null = null;
  private isFed = false;
  /** The aim the angled-spike lesson asks for, and the aim of the player's last spike. */
  wantedAim: Aim = -1;
  lastAim: Aim = 0;
  /** The tempo and position blue's CPU setter always sets. */
  blueTempo: SetTempo = 'slow';
  bluePosition: SetPosition = 'middle';
  /** How the player's approach started in this try: seconds early (+) or late (-), and meters short. */
  approach: { wait: number; shortBy: number } | null = null;
  /** The player's swing in this try: hit, or how it missed. */
  swing: 'hit' | 'early' | 'late' | 'reach' | null = null;
  /** Where along the baseline red serves from, or null for anywhere. */
  redServeX: number | null = null;
  /** Whether the human's last hit was made in a dive. */
  lastContactWasDive = false;
  /** A spot on the sand the lesson asks for, or null. */
  target: THREE.Vector3 | null = null;
  /** The human's last hit in this try. */
  lastContact: ContactEvent | null = null;
  /** All four players are run by the CPU: the human only watches. */
  isDemo = false;
  /** A line about what just happened in a demo, or null. */
  caption: string | null = null;
  /** The pages being read, or null while the lesson is played. */
  pages: readonly string[] | null = null;
  page = 0;
  /** Game seconds since the try began. */
  timer = 0;
  /** The last touch a caption was written for. */
  seenTouch: BallTouch | null = null;
  /** When the demo's point was made, in `timer` seconds, or null before. */
  pointAt: number | null = null;
  /** Reused for the serve's zoom. */
  readonly serveFocus = new THREE.Vector3();

  private isOutro = false;
  /** The instructions the player has read, or null. */
  private readText: string | null = null;
  private isHeld = false;
  private waiting = 0; // seconds until the next try or lesson, while a message is shown
  private next: 'retry' | 'lesson' = 'retry';
  /** Successes so far in this lesson. A failure does not take one away. */
  successes = 0;
  /** Failed tries so far in this lesson. */
  failures = 0;
  private run: TutorialRun = 'full';

  constructor(
    private readonly world: TutorialWorld,
    private readonly clock: GameClock,
  ) {}

  get lesson(): Lesson {
    return LESSONS[this.lessonIndex];
  }

  /** What the coach says now: a page, or the lesson's instructions. */
  get text(): string {
    if (this.pages !== null) return this.pages[this.page];
    const { text } = this.lesson;
    return typeof text === 'string' ? text : text(this);
  }

  /** The players the CPU runs right now. */
  get cpuPlayers(): readonly PlayerState[] {
    if (this.isFinished || this.pages !== null || this.message !== null || this.isReading) return [];
    return this.lesson.cpus?.(this.world, this) ?? [];
  }

  /** Stops the picture for a moment, in real seconds. */
  freeze(realSeconds: number): void {
    this.clock.hold(realSeconds);
  }

  /** A whole run, full or quick, not a single lesson picked from the list. */
  get isRun(): boolean {
    return this.run !== 'one';
  }

  /** The lesson after this one in the run, or -1 when this is the last. */
  get nextLessonIndex(): number {
    if (this.run === 'one') return -1;
    const fits = (each: Lesson) => (this.run === 'quick' ? each.isQuick === true : each.isBonus === this.lesson.isBonus);
    const offset = LESSONS.slice(this.lessonIndex + 1).findIndex(fits);
    return offset < 0 ? -1 : this.lessonIndex + 1 + offset;
  }


  /** The instructions of this try are new: nothing moves until the player has read them and pressed Space. */
  get isReading(): boolean {
    return !this.isFinished && this.pages === null && this.message === null && this.text !== this.readText;
  }

  /** The lesson is done and its praise stays until Space, so it never rushes on to the next one. */
  get isHolding(): boolean {
    return this.message !== null && this.next === 'lesson' && this.isHeld;
  }

  /** What Space does now: the next page, start the try, or go on to the next lesson. False if nothing. */
  pressSpace(): boolean {
    if (this.pages !== null) this.nextPage();
    else if (this.isReading) this.readText = this.text;
    else if (this.isHolding) {
      this.isHeld = false;
      this.waiting = TUTORIAL.transition.fadeSeconds;
    } else return false;
    return true;
  }

  /** Whether the set and attack indicators show in this lesson. */
  get showsAttack(): boolean {
    return this.lesson.showsAttack === true && !this.isDemo;
  }

  /** The lesson's moment to press, or null. */
  get cue(): TimingCue | null {
    if (this.isFinished || this.pages !== null || this.message !== null || this.isReading) return null;
    return this.lesson.cue?.(this.world, this) ?? null;
  }

  /** Where the lesson's arrow points, or null. */
  get pointer(): THREE.Vector3 | null {
    if (this.isFinished || this.pages !== null || this.message !== null) return null;
    return this.lesson.pointer?.(this.world, this) ?? null;
  }

  /** The lesson keeps the player still for now. */
  get holdsPlayer(): boolean {
    if (this.isFinished || this.pages !== null || this.message !== null || this.isReading) return false;
    return this.lesson.holdsPlayer?.(this.world) ?? false;
  }

  /** What the camera zooms in on, or null. */
  get focus(): Focus | null {
    if (this.isFinished || this.pages !== null) return null;
    return this.lesson.focus?.(this.world, this) ?? null;
  }

  /** From the given lesson: the whole run, the quick start, or only that one lesson. */
  start(lessonIndex: number, run: TutorialRun): void {
    this.fade = 0;
    this.readText = null;
    this.run = run;
    this.isFinished = false;
    this.startLesson(lessonIndex);
  }

  /** Leaves the tutorial and puts the game speed back. */
  stop(): void {
    this.clock.timeScale = 1;
    this.target = null;
    this.isDemo = false;
  }

  /** Space while the coach is talking. */
  nextPage(): void {
    if (this.pages === null) return;
    this.page += 1;
    if (this.page < this.pages.length) return;
    this.pages = null;
    if (this.isOutro) this.nextLesson();
    else this.beginTries();
  }

  skip(): void {
    this.nextLesson();
  }

  onContact(player: PlayerState, contact: ContactEvent): void {
    if (player !== this.world.human) return;
    this.lastContact = contact;
    this.lastContactWasDive = player.action.kind === 'dive';
    if (contact.kind === 'spike' || contact.kind === 'tip') this.lastAim = aimOf(player);
  }

  update(deltaSeconds: number): void {
    if (this.isFinished) return;
    const realSeconds = deltaSeconds / Math.max(this.clock.timeScale, 0.01);
    const { fadeSeconds } = TUTORIAL.transition;
    // After a lesson ended in the dark, the next one comes up out of it.
    if (this.next !== 'lesson' || this.message === null) this.fade = Math.max(this.fade - realSeconds / fadeSeconds, 0);
    if (this.pages !== null || this.isReading) return;
    this.guideAge += deltaSeconds;
    this.timer += deltaSeconds;
    if (this.message !== null) {
      if (!this.isHolding) this.waiting -= realSeconds; // real waiting, not slowed down with the game
      if (this.isSuccess) this.slowDown(realSeconds);
      if (this.next === 'lesson') this.fade = Math.min(Math.max(1 - this.waiting / fadeSeconds, 0), 1);
      if (this.waiting > 0) return;
      if (this.next === 'lesson') this.nextLesson();
      else this.retry();
      return;
    }
    if (this.lesson.feed && !this.isFed && this.timer >= TUTORIAL.feedSeconds) {
      this.isFed = true;
      this.lesson.feed(this.world);
    }
    // Should red's server ever not toss, toss for it, so a lesson can never wait forever.
    const server = this.world.opponents[0];
    const isStuck = server.action.kind === 'serve' && server.action.phase === 'hold' && this.timer > TUTORIAL.serveWaitSeconds;
    if (isStuck && this.cpuPlayers.includes(server)) server.commands.press('serve');
    const verdict = this.lesson.judge(this.world, this);
    if (verdict === null) return;
    if (verdict !== 'done') {
      this.failures += 1;
      this.show(verdict, false, 'retry');
      return;
    }
    const speedBefore = this.speed;
    this.successes += 1;
    const word = this.lesson.praise?.(this) ?? (this.lastContact?.verdict === 'perfect' ? 'Perfect!' : 'Good!');
    const praise = word + (this.note ? ` ${this.note}` : '');
    if (this.successes < this.goal && this.lesson.next) {
      this.lesson.next(this.world, this);
      this.guideAge = 0;
    } else if (this.successes < this.goal) {
      this.show(`${praise} ${this.lesson.between?.(this) ?? this.announceSpeed(speedBefore)}`, true, 'retry');
    } else if (this.lesson.outro) {
      this.isOutro = true;
      this.showPages(this.lesson.outro);
    } else {
      // The moment slows down and fades out, then the next lesson (or the menu) fades in.
      this.show(this.goal > 1 ? `${praise} Lesson done!` : praise, true, 'lesson');
      this.isHeld = true;
      this.waiting = TUTORIAL.transition.fadeSeconds;
    }
  }

  /** A success plays on in slow motion for a moment: it eases down to `TUTORIAL.transition.slowScale`. */
  private slowDown(realSeconds: number): void {
    this.successAge += realSeconds;
    const { slowScale, easeSeconds } = TUTORIAL.transition;
    const ease = THREE.MathUtils.smoothstep(this.successAge, 0, easeSeconds);
    this.clock.timeScale = THREE.MathUtils.lerp(this.successSpeed, slowScale, ease);
  }

  /** Successes this lesson needs. Fast lessons step up the speed with each one. */
  get goal(): number {
    return this.lesson.isFast ? TUTORIAL.speedSteps.length : (this.lesson.repeats ?? 1);
  }

  /** The game speed for the current try. */
  get speed(): number {
    const { isFast, speed } = this.lesson;
    if (!isFast) return speed ?? 1;
    const steps = TUTORIAL.speedSteps;
    return steps[Math.min(this.successes, steps.length - 1)];
  }

  /** Says before the next try that it will be faster, so it does not come as a surprise. */
  private announceSpeed(before: number): string {
    const left = this.goal - this.successes;
    const more = `${left} more to go.`;
    if (this.speed <= before) return more;
    return this.speed >= 1 ? `${more} The next one is at full speed!` : `${more} The next one is a bit faster.`;
  }

  private show(message: string, isSuccess: boolean, next: Tutorial['next']): void {
    this.isHeld = false;
    this.successAge = 0;
    this.successSpeed = this.clock.timeScale;
    this.message = message;
    this.isSuccess = isSuccess;
    this.next = next;
    // Long enough to read: a longer message stays longer.
    const { success, fail, perChar, extra } = TUTORIAL.messageSeconds;
    this.waiting = Math.max(isSuccess ? success : fail, extra + message.length * perChar);
  }

  private nextLesson(): void {
    const next = this.nextLessonIndex;
    if (next < 0) {
      this.isFinished = true;
      this.stop();
      return;
    }
    this.startLesson(next);
  }

  private startLesson(index: number): void {
    this.lessonIndex = index;
    this.isOutro = false;
    this.successes = 0;
    this.failures = 0;
    const { role, intro } = this.lesson;
    if (role) {
      setRole(this.world.human, role);
      setRole(this.world.teammate, role === 'setter' ? 'spiker' : 'setter');
    }
    if (intro) this.showPages(intro);
    else this.beginTries();
  }

  /** Everyone at home and the ball aside, so nothing moves while the coach talks. */
  private showPages(pages: readonly string[]): void {
    this.clearTry();
    this.clock.timeScale = 1;
    placeHome(this.world);
    putBallAside(this.world);
    this.pages = pages;
    this.page = 0;
  }

  private beginTries(): void {
    this.successes = 0;
    this.retry();
  }

  private retry(): void {
    this.clock.timeScale = this.speed;
    this.clearTry();
    placeHome(this.world);
    this.lesson.setup(this.world, this);
  }

  private clearTry(): void {
    this.message = null;
    this.lastContact = null;
    this.lastContactWasDive = false;
    this.note = null;
    this.redServeX = null;
    this.redShot = null;
    this.blueTempo = 'slow';
    this.bluePosition = 'middle';
    this.approach = null;
    this.swing = null;
    this.lastAim = 0;
    this.isFed = false;
    this.guideAge = 0;
    this.target = null;
    this.isDemo = false;
    this.caption = null;
    this.pages = null;
    this.timer = 0;
    this.seenTouch = null;
    this.pointAt = null;
  }
}
