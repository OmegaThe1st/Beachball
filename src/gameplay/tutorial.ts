import * as THREE from 'three';
import { GameClock } from '../core/gameClock';
import { BallState, BallTouch, CourtHalf, resetBall } from '../physics/ballState';
import { BALL_RADIUS, HALF_WIDTH } from '../world/constants';
import { TUTORIAL } from './actionConfig';
import { homeOf, judgeRally } from './match';
import { ContactEvent, PlayerRole, PlayerState, placePlayer, setRole, sideSign } from './playerState';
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
  /** Fast lessons are done once at reduced speed, then once at full speed. */
  isFast?: boolean;
  /** Game speed for a lesson that is not fast. Default 1. */
  speed?: number;
  /** Puts players and ball in place. Called at the start and again after every try. */
  setup(world: TutorialWorld, tutorial: Tutorial): void;
  judge(world: TutorialWorld, tutorial: Tutorial): Verdict;
  /** What the camera zooms in on right now, or null for the usual view. */
  focus?(world: TutorialWorld, tutorial: Tutorial): Focus | null;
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
    setup({ opponents, ball }, tutorial) {
      tutorial.isDemo = true;
      startServe(opponents[0], ball); // red serves, so blue shows the pass, the set and the spike
    },
    judge: followDemo,
  },
  {
    name: 'Serve',
    intro: [
      'Every rally starts with a serve, from behind the back line of your half.',
      "The serve is about timing. I'll slow things down the first time and zoom in on you.",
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
    text: 'After the serve, get ready to receive. Walk to the ring with [W] [A] [S] [D].',
    guide: 'target',
    setup(world, tutorial) {
      const { human } = world;
      const home = homeOf(human);
      const sign = sideSign(human.half);
      tutorial.target = new THREE.Vector3(-Math.sign(home.x || 1) * 2.5, 0, sign * 4);
      putBallAside(world);
    },
    judge({ human }, { target }) {
      if (target === null) return null;
      const dx = human.position.x - target.x;
      const dz = human.position.z - target.z;
      return Math.hypot(dx, dz) < TUTORIAL.targetRadius ? 'done' : null;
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
  private next: 'retry' | 'lesson' | 'full speed' = 'retry';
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

  /** In the demo, red only serves and then stands still, so the rally stays short. */
  get isRedWaiting(): boolean {
    return this.isDemo && this.world.ball.lastTouch?.half === 'human';
  }

  /** Stops the picture for a moment, in real seconds. */
  freeze(realSeconds: number): void {
    this.clock.hold(realSeconds);
  }

  /** Started from the first lesson, not a single lesson picked from the list. */
  get isFullRun(): boolean {
    return !this.onlyOne;
  }

  get isSlow(): boolean {
    return this.clock.timeScale < 1;
  }

  /** What the camera zooms in on, or null. */
  get focus(): Focus | null {
    if (this.isFinished || this.pages !== null) return null;
    return this.lesson.focus?.(this.world, this) ?? null;
  }

  /** From the given lesson; with `onlyOne` the tutorial ends after it. */
  start(lessonIndex: number, onlyOne: boolean): void {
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
    if (player === this.world.human) this.lastContact = contact;
  }

  update(deltaSeconds: number): void {
    if (this.isFinished || this.pages !== null) return;
    this.guideAge += deltaSeconds;
    this.timer += deltaSeconds;
    if (this.message !== null) {
      // Real waiting, not slowed down with the game.
      this.waiting -= deltaSeconds / Math.max(this.clock.timeScale, 0.01);
      if (this.waiting > 0) return;
      if (this.next === 'lesson') this.nextLesson();
      else this.retry(this.next === 'full speed');
      return;
    }
    const verdict = this.lesson.judge(this.world, this);
    if (verdict === null) return;
    if (verdict !== 'done') {
      this.show(verdict, false, 'retry');
    } else if (this.lesson.isFast && this.isSlow) {
      this.show('Good. Now at full speed.', true, 'full speed');
    } else if (this.lesson.outro) {
      this.isOutro = true;
      this.showPages(this.lesson.outro);
    } else {
      this.show(this.lastContact?.verdict === 'perfect' ? 'Perfect!' : 'Well done!', true, 'lesson');
    }
  }

  private show(message: string, isSuccess: boolean, next: Tutorial['next']): void {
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
    this.clock.timeScale = this.lesson.isFast ? TUTORIAL.slowTimeScale : (this.lesson.speed ?? 1);
    this.retry(false);
  }

  private retry(isFullSpeed: boolean): void {
    if (isFullSpeed) this.clock.timeScale = 1;
    this.clearTry();
    placeHome(this.world);
    this.lesson.setup(this.world, this);
  }

  private clearTry(): void {
    this.message = null;
    this.lastContact = null;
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
