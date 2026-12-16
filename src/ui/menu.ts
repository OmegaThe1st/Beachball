import { DIFFICULTIES, Difficulty } from '../gameplay/actionConfig';
import { PlayerRole } from '../gameplay/playerState';
import { COACH_NAME, LESSONS } from '../gameplay/tutorial';
import { COACH_SVG } from './tutorialPanel';

/**
 * match: just the game. practice: the same game with the debug tools, no score and no automatic next serve.
 * tutorial: lessons that feed the balls and say what to do.
 */
export type GameMode = 'match' | 'practice' | 'tutorial';

/** Where the tutorial begins, and whether it stops after that one lesson. */
export interface LessonChoice {
  index: number;
  onlyOne: boolean;
}

interface MenuActions {
  start(mode: GameMode, role: PlayerRole, difficulty: Difficulty, lesson: LessonChoice): void;
  quit(): void;
  skipLesson(): void;
}

/** Set once the whole tutorial has been run, which unlocks its single lessons. */
const TUTORIAL_DONE_KEY = 'beachball.tutorialDone';

const CSS = `
.menu { position:fixed; inset:0; z-index:10; display:flex; align-items:center; justify-content:center;
  background:rgba(16,24,40,0.45); color:#fff; font:600 15px/1.3 system-ui,sans-serif; }
.menu[hidden] { display:none; }
.menu-card { box-sizing:border-box; width:340px; max-width:92vw; padding:28px; border-radius:20px; display:grid; gap:12px;
  background:rgba(16,24,40,0.88); box-shadow:0 12px 40px rgba(0,0,0,0.35); }
.menu h1 { margin:0 0 8px; font-size:34px; font-weight:800; text-align:center; }
.menu button { font:inherit; color:inherit; border:0; border-radius:12px; padding:13px 16px; cursor:pointer;
  background:rgba(255,255,255,0.12); }
.menu button:hover { background:rgba(255,255,255,0.22); }
/* Keyboard focus: the hover color, no ring. */
.menu button:focus-visible { outline:none; background:rgba(255,255,255,0.22); }
.menu button small { display:block; margin-top:2px; font-size:12px; font-weight:500; opacity:0.75; }
.menu .primary, .menu [aria-pressed=true] { background:#ffe066; color:#101828; }
.menu .primary:hover, .menu [aria-pressed=true]:hover, .menu .primary:focus-visible { background:#ffeb99; }
.menu-choice { display:grid; grid-auto-flow:column; grid-auto-columns:1fr; gap:8px; margin:0 0 8px; padding:0; border:0; }
.menu-choice legend { padding:0 0 6px; font-size:13px; opacity:0.8; }
.menu-choice button { padding-inline:8px; }
/* The tutorial's menu: the card flies from the middle to a wide bar at the top, so the court shows below it. */
.menu:has(.menu-bar) { background:rgba(16,24,40,0.15); }
.menu-card.menu-bar { position:fixed; left:50%; top:16px; transform:translateX(-50%); width:min(1240px,97vw);
  display:flex; align-items:center; gap:10px; padding:14px 18px; }
/* An empty card that moves from the last screen's place to the bar's, while the bar itself waits to fade in. */
.menu-ghost { position:fixed; z-index:11; border-radius:20px; background:rgba(16,24,40,0.88); pointer-events:none;
  box-shadow:0 12px 40px rgba(0,0,0,0.35); }
.menu-card.menu-bar { background:rgba(16,24,40,0.92); box-shadow:none; }
.menu-bar h1 { margin:0; font-size:22px; line-height:1.1; text-align:left; }
.menu-bar button { white-space:nowrap; }
.menu-tutorial-head { display:flex; align-items:center; gap:10px; flex:none; margin-right:4px; }
.menu-tutorial-head svg { display:block; width:44px; height:auto; }
.menu-tutorial-head small { display:block; margin-top:2px; font-size:12px; font-weight:500; opacity:0.7; }
.menu .menu-start { padding:13px 20px; }
.menu .menu-ghost-button { background:transparent; border:1px solid rgba(255,255,255,0.2); }
.menu-tutorial-note { flex:1; font-size:13px; font-weight:500; opacity:0.75; }
.menu-tutorial-note[hidden] { display:none; }
/* A lesson: a number (or a star for a bonus) in a small round badge, then its name. */
.menu .menu-lesson { display:flex; align-items:center; gap:7px; padding:9px 13px 9px 9px; font-size:14px; border-radius:999px; }
.menu-lesson b { display:grid; place-items:center; width:22px; height:22px; border-radius:50%; font-size:12px;
  background:rgba(255,255,255,0.16); }
/* The single lessons: a few at a time, and arrows that scroll to the next few. */
.menu-lessons { display:flex; flex:1; min-width:0; align-items:center; gap:6px; }
.menu-lessons-track { display:flex; flex:1; min-width:0; gap:8px; overflow:hidden; scroll-behavior:smooth; }
.menu .menu-arrow { flex:none; width:34px; height:34px; padding:0; border-radius:50%; font-size:20px; line-height:1; }
.menu .menu-arrow:disabled { opacity:0.25; cursor:default; background:rgba(255,255,255,0.12); }
.menu-lessons[hidden], .menu-bar .menu-sound { display:none; }
.menu-sound { display:flex; align-items:center; gap:14px; margin-top:4px; }
.menu-sound button { flex:none; width:104px; padding:9px 0; font-size:13px; }
.menu-sound input { flex:1; min-width:0; accent-color:#ffe066; }
.menu-sound button.menu-icon { width:40px; padding:9px 0; display:flex; align-items:center; justify-content:center; }
`;

/**
 * The start, pause and result screens. The game does not run behind the pause screen, and while any of them
 * is open the menu keeps key presses to itself, so choosing a button never also plays the ball.
 */
export class Menu {
  private readonly element = document.createElement('div');
  private readonly title: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly result: HTMLElement;
  private readonly resultText: HTMLElement;
  private readonly resultDetails = document.createElement('div');
  private readonly lessons: HTMLElement;
  private readonly tutorialButton: HTMLButtonElement;
  private readonly playButton: HTMLButtonElement;
  private readonly lessonList = document.createElement('div');
  private readonly tutorialNote = document.createElement('div');
  /** Only in the tutorial, and only here, so it cannot be pressed by accident. */
  private readonly skipButton = button('Skip lesson', () => {
    this.actions.skipLesson();
    this.close();
  });
  private isTutorialDone = readTutorialDone();
  private lesson: LessonChoice = { index: 0, onlyOne: false };
  private role: PlayerRole = 'setter';
  private difficulty: Difficulty = 'medium';
  private mode: GameMode = 'match';

  /** @param soundControl shown at the bottom of every screen */
  constructor(
    private readonly actions: MenuActions,
    private readonly soundControl: HTMLElement,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const roles = choice('Your role', ['setter', 'spiker'], this.role, (role) => (this.role = role));
    const difficulties = choice('Opponents', DIFFICULTIES, this.difficulty, (difficulty) => (this.difficulty = difficulty));

    const play = button('Play', () => this.start('match'), 'First to 11, with a CPU teammate');
    const resume = button('Resume', () => this.close());
    play.className = resume.className = 'primary';
    this.playButton = play;
    this.tutorialButton = button('Tutorial', () => this.open(this.lessons), 'A coach shows you the game');
    this.title = card(
      'Beachball',
      roles,
      difficulties,
      play,
      this.tutorialButton,
      // Practice is the debug tools' mode, so it only exists on the dev server.
      ...(import.meta.env.DEV ? [button('Practice', () => this.start('practice'), 'With all the testing tools')] : []),
    );
    // Single lessons only show once the whole tutorial has been run.
    const startHere = button('▶  Start here', () => this.startLesson({ index: 0, onlyOne: false }));
    startHere.className = 'primary menu-start';
    const list = this.lessonList;
    list.className = 'menu-lessons';
    const track = document.createElement('div');
    track.className = 'menu-lessons-track';
    track.append(
      ...LESSONS.map(({ name, isBonus }, index) => lessonButton(isBonus ? '★' : String(index + 1), name, isBonus === true, () =>
        this.startLesson({ index, onlyOne: true }),
      )),
    );
    const back = arrow('‹', 'Earlier lessons', () => track.scrollBy({ left: -track.clientWidth * 0.8 }));
    const forward = arrow('›', 'More lessons', () => track.scrollBy({ left: track.clientWidth * 0.8 }));
    // Each arrow only works while there is more to see on its side.
    const updateArrows = () => {
      back.disabled = track.scrollLeft <= 1;
      forward.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
    };
    track.addEventListener('scroll', updateArrows);
    new ResizeObserver(updateArrows).observe(track);
    list.append(back, track, forward);
    // The coach and what the tutorial is, the start, then the single lessons (or, before the first run, a note).
    const mainCount = LESSONS.filter((each) => !each.isBonus).length;
    const head = document.createElement('div');
    head.className = 'menu-tutorial-head';
    head.innerHTML = COACH_SVG;
    const heading = document.createElement('div');
    const title = document.createElement('h1');
    title.textContent = 'Tutorial';
    const subtitle = document.createElement('small');
    subtitle.textContent = `With ${COACH_NAME} · ${mainCount} lessons · about 5 min`;
    heading.append(title, subtitle);
    head.append(heading);
    this.tutorialNote.className = 'menu-tutorial-note';
    this.tutorialNote.textContent = 'Short lessons, from the serve to a real point. After your first run you can replay any lesson, and try the bonus ones.';
    const backButton = button('Back', () => this.open(this.title));
    backButton.className = 'menu-ghost-button';
    this.lessons = document.createElement('div');
    this.lessons.className = 'menu-card menu-bar';
    this.lessons.append(head, startHere, list, this.tutorialNote, backButton);
    this.showTutorialState();
    this.pause = card(
      'Paused',
      resume,
      button('Restart', () => this.start(this.mode)),
      this.skipButton,
      button('Main menu', () => this.quit()),
    );
    const again = button('Play again', () => this.start(this.mode));
    again.className = 'primary';
    this.result = card('', this.resultDetails, again, button('Main menu', () => this.quit()));
    this.resultText = this.result.firstElementChild as HTMLElement;

    this.element.className = 'menu';
    document.body.appendChild(this.element);
    this.open(this.title);

    // In the capture phase, so this comes before the listeners of the game and of the debug tools.
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.code === 'Escape' && !event.repeat) {
          if (!this.isOpen) this.open(this.pause);
          else if (this.isPaused) this.close();
        }
        if (this.isOpen) event.stopPropagation();
      },
      { capture: true },
    );
  }

  /** The end of a match. `text` says who won, `details` is shown below it. */
  showResult(text: string, details: HTMLElement): void {
    this.resultText.textContent = text;
    this.resultDetails.replaceChildren(details);
    this.open(this.result);
  }

  /** Opens the pause screen, unless a menu screen is already open. */
  pauseGame(): void {
    if (!this.isOpen) this.open(this.pause);
  }

  get isPaused(): boolean {
    return this.isOpen && this.pause.isConnected;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** The whole tutorial has been run once: from now on its lessons can be picked one by one. */
  markTutorialDone(): void {
    this.isTutorialDone = true;
    try {
      localStorage.setItem(TUTORIAL_DONE_KEY, '1');
    } catch {
      // Storage may be blocked; then it is only remembered until the page is closed.
    }
    this.showTutorialState();
  }

  /** Before the first full run the tutorial is the suggested start, and it has no single lessons yet. */
  private showTutorialState(): void {
    this.lessonList.hidden = !this.isTutorialDone;
    this.tutorialNote.hidden = this.isTutorialDone;
    this.tutorialButton.className = this.isTutorialDone ? '' : 'primary';
    this.playButton.className = this.isTutorialDone ? 'primary' : '';
  }

  /** Back to the start screen, for example when the tutorial is over. */
  showTitle(): void {
    this.open(this.title);
  }

  private startLesson(lesson: LessonChoice): void {
    this.lesson = lesson;
    this.start('tutorial');
  }

  private start(mode: GameMode): void {
    this.mode = mode;
    this.actions.start(mode, this.role, this.difficulty, this.lesson);
    this.close();
  }

  private quit(): void {
    this.actions.quit();
    this.open(this.title);
  }

  private open(screen: HTMLElement): void {
    this.skipButton.hidden = this.mode !== 'tutorial';
    const previous = this.isOpen ? this.element.firstElementChild : null;
    const from = previous?.getBoundingClientRect() ?? null;
    screen.append(this.soundControl); // there is only one, so it moves along
    this.element.replaceChildren(screen);
    this.element.hidden = false;
    screen.querySelector<HTMLElement>('.primary')?.focus(); // so Enter is enough
    if (from && screen !== previous) morph(from, screen);
  }

  private close(): void {
    this.element.hidden = true;
    (document.activeElement as HTMLElement | null)?.blur(); // so Enter or Space cannot press a hidden button
  }
}

const MORPH_MS = 420;

/**
 * Moves an empty card from `from` to where `screen` is, then fades the screen in. Only the empty card changes
 * size, so nothing inside has to be laid out again on every frame, which keeps it smooth.
 */
function morph(from: DOMRect, screen: HTMLElement): void {
  const to = screen.getBoundingClientRect();
  if (Math.abs(from.width - to.width) < 2 && Math.abs(from.height - to.height) < 2) return;
  const ghost = document.createElement('div');
  ghost.className = 'menu-ghost';
  document.body.append(ghost);
  const box = (rect: DOMRect): Keyframe => ({
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  const easing = 'cubic-bezier(.45,0,.2,1)';
  ghost.animate([box(from), box(to)], { duration: MORPH_MS, easing, fill: 'forwards' }).onfinish = () => ghost.remove();
  screen.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: MORPH_MS - 60, fill: 'backwards' });
}

function readTutorialDone(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

/** A lesson in the list: its number (or a star) in a badge, then its name. */
function lessonButton(badge: string, name: string, isBonus: boolean, onClick: () => void): HTMLButtonElement {
  const element = button('', onClick);
  element.className = 'menu-lesson';
  const mark = document.createElement('b');
  mark.textContent = badge;
  element.append(mark, name);
  element.title = isBonus ? `Bonus lesson: ${name}` : `Lesson ${badge}: ${name}`;
  return element;
}

function arrow(text: string, label: string, onClick: () => void): HTMLButtonElement {
  const element = button(text, onClick);
  element.className = 'menu-arrow';
  element.setAttribute('aria-label', label);
  return element;
}

function button(text: string, onClick: () => void, note?: string): HTMLButtonElement {
  const element = document.createElement('button');
  element.textContent = text;
  if (note) {
    const small = document.createElement('small');
    small.textContent = note;
    element.append(small);
  }
  element.addEventListener('click', onClick);
  return element;
}

/** A row of buttons of which exactly one is chosen. */
function choice<T extends string>(label: string, options: readonly T[], initial: T, onChoose: (option: T) => void): HTMLElement {
  const element = document.createElement('fieldset');
  element.className = 'menu-choice';
  const legend = document.createElement('legend');
  legend.textContent = label;
  const choose = (chosen: T): void => {
    buttons.forEach((each, index) => each.setAttribute('aria-pressed', String(options[index] === chosen)));
    onChoose(chosen);
  };
  const buttons = options.map((option) => button(option[0].toUpperCase() + option.slice(1), () => choose(option)));
  choose(initial);
  element.append(legend, ...buttons);
  return element;
}

function card(heading: string, ...content: HTMLElement[]): HTMLElement {
  const element = document.createElement('div');
  element.className = 'menu-card';
  const title = document.createElement('h1');
  title.textContent = heading;
  element.append(title, ...content);
  return element;
}
