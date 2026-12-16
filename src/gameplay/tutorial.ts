import * as THREE from 'three';
import { GameClock } from '../core/gameClock';
import { BallState, BallTouch, CourtHalf, launchBall, resetBall } from '../physics/ballState';
import { BALL_RADIUS, GRAVITY, HALF_WIDTH } from '../world/constants';
import { BLOCK, CPU, DIVE, RECEIVE, SERVE, SET, TUTORIAL } from './actionConfig';
import { flightSeconds, velocityToArrive } from './launchSolver';
import { secondsToFallTo } from './ballPrediction';
import { homeOf, judgeRally } from './match';
import { ContactEvent, ContactVerdict, PlayerRole, PlayerState, placePlayer, setRole, sideSign } from './playerState';
import { startServe } from './serve';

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
  text: string;
  /** Pages the coach says before the lesson starts, one per Space, while nothing moves. */
  intro?: readonly string[];
  /** Pages the coach says once the lesson is done. */
  outro?: readonly string[];
  /** The guide the text names, which pulses for a moment when the lesson (re)starts. */
  guide?: 'target' | 'serveRing';
  role?: PlayerRole;
  /** Successes needed when the lesson is not fast. Default 1. */
  repeats?: number;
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
  /** Hides the ring where the ball would land. */
  hidesLanding?: boolean;
  /** Shows the set and attack indicators (set choice, approach spot, shots). Off until a lesson is about them. */
  showsAttack?: boolean;
  /** When to press, for a timing that has no ring around the ball, or null. Shown above the player. */
  cue?(world: TutorialWorld): TimingCue | null;
  /** The players the CPU runs right now, to feed a ball or show something. Everyone else waits. Default none. */
  cpus?(world: TutorialWorld, tutorial: Tutorial): readonly PlayerState[];
}

/** What went wrong with a pass, by its verdict. */
const PASS_FAULTS: Partial<Record<ContactVerdict, string>> = {
  early: 'Early: the pass dropped short. Press a little later.',
  late: 'Late: the pass went flat. Press a little sooner.',
  stretched: 'Off-center: it glanced off sideways. Stand right where the ball comes down.',
};

/** Red's server serves, then stands still like everyone else. */
function redServes({ opponents }: TutorialWorld): readonly PlayerState[] {
  return opponents[0].action.kind === 'serve' ? [opponents[0]] : [];
}

/** Red passes to its setter, as if it had received a serve, so that it sets and attacks. */
function passToRedSetter({ opponents, ball }: TutorialWorld): void {
  const [passer] = opponents;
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

const TEAM_NAMES: Record<CourtHalf, string> = { human: 'Blue', ai: 'Red' };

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
    intro: [
      'Every rally starts with a serve, from behind the back line of your half.',
      "The serve is about timing. We start in slow motion and speed up with every good serve. I'll zoom in on you.",
    ],
    text: 'Press [J] to toss. Press [J] again when the ring around the ball turns green. [A] [D] aim along the line.',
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
    focus({ human }, { serveFocus }) {
      // Close on the server until the hit, then back out to watch the ball fly.
      const { action } = human;
      if (action.kind !== 'serve' || action.swing?.hasHit) return null;
      serveFocus.set(human.position.x, TUTORIAL.zoom.serveHeight, human.position.z);
      return { point: serveFocus, radius: TUTORIAL.zoom.serveRadius };
    },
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
    name: 'Dive',
    intro: [
      "Some balls come down too far away to reach standing. Then you dive.",
      'Run toward the ball and press [L]. The faster you run, the further you fly.',
    ],
    text: 'Run to the yellow ring. When it says DIVE, press [L].',
    hidesLanding: true, // the yellow ring is the place to go; where it would land only confuses
    guide: 'target',
    cue: diveCue,
    isFast: true,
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
        // Getting there in time counts too: the lesson is about reaching a far ball, and a press of [L] on the spot
        // plays it standing. The coach still says what a dive would have added.
        if (!lastContactWasDive) tutorial.note = 'You got there standing. A dive reaches even further.';
        return 'done';
      }
      if (world.ball.landing === null) return null;
      if (isRedMiss(world)) return 'Red missed that one. Here it comes again.';
      return 'Too far. Start running sooner, then press [L] to dive at it.';
    },
  },
  {
    name: 'Dig',
    intro: [
      'Now red attacks. Saving a spike is called a dig: the same pass as a receive, only much faster.',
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
    name: 'Block',
    intro: [
      'The best defence is at the net: jump with your hands up and the spike bounces straight back. That is a block.',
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
];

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
 * Wait while the ball is still high, go while a dive started now reaches it. The window was found by trying
 * presses at each moment in a headless run of this lesson; it starts a little early to allow for reaction time.
 */
function diveCue(world: TutorialWorld): TimingCue | null {
  const time = untilDiveHeight(world);
  if (time === null || world.human.action.kind !== 'free') return null;
  const { from, to } = TUTORIAL.diveGo;
  if (time > from) return { text: 'Wait', isGo: false };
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
  private waiting = 0; // seconds until the next try or lesson, while a message is shown
  private next: 'retry' | 'lesson' = 'retry';
  /** Successes so far in this lesson. A failure does not take one away. */
  successes = 0;
  private onlyOne = false;

  constructor(
    private readonly world: TutorialWorld,
    private readonly clock: GameClock,
  ) {}

  get lesson(): Lesson {
    return LESSONS[this.lessonIndex];
  }

  /** What the coach says now: a page, or the lesson's instructions. */
  get text(): string {
    return this.pages === null ? this.lesson.text : this.pages[this.page];
  }

  /** The players the CPU runs right now. */
  get cpuPlayers(): readonly PlayerState[] {
    if (this.isFinished || this.pages !== null || this.message !== null) return [];
    return this.lesson.cpus?.(this.world, this) ?? [];
  }

  /** Stops the picture for a moment, in real seconds. */
  freeze(realSeconds: number): void {
    this.clock.hold(realSeconds);
  }

  /** Started from the first lesson, not a single lesson picked from the list. */
  get isFullRun(): boolean {
    return !this.onlyOne;
  }


  /** Whether the set and attack indicators show in this lesson. */
  get showsAttack(): boolean {
    return this.lesson.showsAttack === true && !this.isDemo;
  }

  /** The lesson's moment to press, or null. */
  get cue(): TimingCue | null {
    if (this.isFinished || this.pages !== null || this.message !== null) return null;
    return this.lesson.cue?.(this.world) ?? null;
  }

  /** What the camera zooms in on, or null. */
  get focus(): Focus | null {
    if (this.isFinished || this.pages !== null) return null;
    return this.lesson.focus?.(this.world, this) ?? null;
  }

  /** From the given lesson; with `onlyOne` the tutorial ends after it. */
  start(lessonIndex: number, onlyOne: boolean): void {
    this.fade = 0;
    this.onlyOne = onlyOne;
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
  }

  update(deltaSeconds: number): void {
    if (this.isFinished) return;
    const realSeconds = deltaSeconds / Math.max(this.clock.timeScale, 0.01);
    const { fadeSeconds } = TUTORIAL.transition;
    // After a lesson ended in the dark, the next one comes up out of it.
    if (this.next !== 'lesson' || this.message === null) this.fade = Math.max(this.fade - realSeconds / fadeSeconds, 0);
    if (this.pages !== null) return;
    this.guideAge += deltaSeconds;
    this.timer += deltaSeconds;
    if (this.message !== null) {
      this.waiting -= realSeconds; // real waiting, not slowed down with the game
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
      this.show(verdict, false, 'retry');
      return;
    }
    const speedBefore = this.speed;
    this.successes += 1;
    const praise = (this.lastContact?.verdict === 'perfect' ? 'Perfect!' : 'Good!') + (this.note ? ` ${this.note}` : '');
    if (this.successes < this.goal && this.lesson.next) {
      this.lesson.next(this.world, this);
      this.guideAge = 0;
    } else if (this.successes < this.goal) {
      this.show(`${praise} ${this.announceSpeed(speedBefore)}`, true, 'retry');
    } else if (this.lesson.outro) {
      this.isOutro = true;
      this.showPages(this.lesson.outro);
    } else {
      // The moment slows down and fades out, then the next lesson (or the menu) fades in.
      this.show(this.goal > 1 ? `${praise} Lesson done!` : praise, true, 'lesson');
      this.waiting = TUTORIAL.transition.lessonSeconds;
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
    this.successAge = 0;
    this.successSpeed = this.clock.timeScale;
    this.message = message;
    this.isSuccess = isSuccess;
    this.next = next;
    this.waiting = isSuccess ? TUTORIAL.successSeconds : TUTORIAL.failSeconds;
  }

  private nextLesson(): void {
    if (this.onlyOne || this.lessonIndex + 1 >= LESSONS.length) {
      this.isFinished = true;
      this.stop();
      return;
    }
    this.startLesson(this.lessonIndex + 1);
  }

  private startLesson(index: number): void {
    this.lessonIndex = index;
    this.isOutro = false;
    this.successes = 0;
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
