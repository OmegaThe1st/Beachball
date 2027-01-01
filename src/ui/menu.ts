import { DIFFICULTIES, Difficulty } from '../gameplay/actionConfig';
import { PlayerRole } from '../gameplay/playerState';
import { COACH_NAME, LESSONS, type TutorialRun } from '../gameplay/tutorial';
import { LoadingInfo } from './loadingScreen';
import { LobbyView, ONLINE_CSS, OnlinePanel } from './onlinePanel';
import type { OnlineMode } from '../net/online';
import { COACH_SVG } from './tutorialPanel';

/**
 * match: just the game. practice: the same game with the debug tools, no score and no automatic next serve.
 * tutorial: lessons that feed the balls and say what to do. online: a match against people over the internet.
 */
export type GameMode = 'match' | 'practice' | 'tutorial' | 'online';

/** Where the tutorial begins, and which lessons follow. */
export interface LessonChoice {
  index: number;
  run: TutorialRun;
}

interface MenuActions {
  /** False if it cannot start after all, because the online party ended in the meantime. */
  start(mode: GameMode, role: PlayerRole, difficulty: Difficulty, lesson: LessonChoice): boolean;
  quit(): void;
  skipLesson(): void;
  /**
   * Leaving the start screen for the game: the menu no longer reacts, and `go` starts the game once the way there
   * (the character's send-off and the loading screen) is ready for it.
   */
  leaveTitle(info: LoadingInfo, go: () => void): void;
  /** Online: open a party, join one by its code, leave it, or (the host) start the match. */
  hostParty(mode: OnlineMode): void;
  joinParty(mode: OnlineMode, code: string): void;
  leaveParty(): void;
  startParty(): void;
  /** The role picked on the start screen, before Play. */
  previewRole(role: PlayerRole): void;
}

/** Set once the whole tutorial has been run, which unlocks its single lessons. */
const TUTORIAL_DONE_KEY = 'beachball.tutorialDone';

/** How hard each difficulty is, out of five dots. */
const DIFFICULTY_DOTS: Record<Difficulty, number> = { easy: 1, medium: 2, hard: 4, expert: 5 };

/* Dark charcoal panels, thin borders and one gold accent. The start screen is a panel on the left, so the beach
   still shows on the right. */
const CSS = `
.menu { --gold:#f5c542; --gold-soft:rgba(245,197,66,0.12); --line:#2c2c2c; --panel:#161616; --muted:#9a9a9a;
  position:fixed; inset:0; z-index:10; display:flex; align-items:center; justify-content:center;
  background:rgba(8,8,8,0.55); color:#f2f2f2; font:600 15px/1.3 system-ui,'Segoe UI',sans-serif; }
.menu[hidden] { display:none; }
.menu-card { box-sizing:border-box; width:360px; max-width:92vw; max-height:calc(100vh - 24px); overflow:auto; padding:28px; border-radius:16px; display:grid; gap:10px;
  background:var(--panel); border:1px solid var(--line); box-shadow:0 18px 50px rgba(0,0,0,0.5); }
.menu h1 { margin:0 0 8px; font-size:30px; font-weight:800; letter-spacing:-0.02em; text-align:center; }
.menu button { font:inherit; color:inherit; border:1px solid var(--line); border-radius:10px; padding:12px 16px;
  cursor:pointer; background:#1f1f1f; transition:background .12s, border-color .12s; }
.menu button:hover, .menu button:focus-visible { outline:none; background:#262626; border-color:#3a3a3a; }
.menu button small { display:block; margin-top:3px; font-size:12px; font-weight:500; color:var(--muted); }
.menu button:disabled { cursor:default; opacity:0.45; background:#1a1a1a; border-color:var(--line); }
.menu .primary { background:var(--gold); border-color:var(--gold); color:#141414; font-weight:800; }
.menu .primary small { color:rgba(20,20,20,0.7); }
.menu .primary:hover, .menu .primary:focus-visible { background:#ffd45e; border-color:#ffd45e; }
.menu [aria-pressed=true], .menu [aria-pressed=true]:hover { background:var(--gold-soft); border-color:var(--gold); color:var(--gold); }
.menu-ghost { position:fixed; z-index:11; border-radius:16px; background:var(--panel, #161616); pointer-events:none; }
.menu-label { margin:0 0 8px; font-size:11px; font-weight:700; letter-spacing:0.12em; text-transform:uppercase; color:var(--muted); }
.menu-badge { display:inline-block; margin-left:6px; padding:1px 6px; border:1px solid var(--gold); border-radius:4px;
  font-size:10px; font-weight:800; letter-spacing:0.06em; color:var(--gold); vertical-align:middle; }

/* Scrollbars: the browser's own, so the wheel, trackpads and dragging work as always, drawn like the rest. Barely there
   until the pointer is over the panel, gold while it is used. The color is a variable because a scrollbar's own colors
   cannot fade, but a variable on its panel can. */
@property --thumb { syntax:'<color>'; inherits:true; initial-value:transparent; }
.menu-card { --thumb:#2c2c2c; transition:--thumb .25s; }
.menu-card:hover { --thumb:#4d4d4d; }
.menu-card::-webkit-scrollbar { width:14px; height:14px; }
.menu-card::-webkit-scrollbar-track, .menu-card::-webkit-scrollbar-corner { background:transparent; }
.menu-card::-webkit-scrollbar-thumb { min-height:48px; border:4px solid transparent; border-radius:7px;
  background:var(--thumb) padding-box; }
.menu-card::-webkit-scrollbar-thumb:hover { background-color:#c79f35; }
.menu-card::-webkit-scrollbar-thumb:active { background-color:var(--gold); }
@supports not selector(::-webkit-scrollbar) { .menu-card { scrollbar-width:thin; scrollbar-color:var(--thumb) transparent; } }

/* The start screen. */
.menu:has(.menu-home) { justify-content:flex-start; align-items:stretch;
  background:linear-gradient(90deg, rgba(8,8,8,0.6), rgba(8,8,8,0.25) 640px, rgba(8,8,8,0) 75%); }
/* The empty part of the start screen turns the character. */
.menu:has(.menu-home) { cursor:grab; touch-action:none; }
.menu.is-dragging { cursor:grabbing; }
/* After Play: the panel slides away and nothing reacts to a second press. */
.menu.is-leaving { pointer-events:none; background:transparent; transition:background .45s; }
.menu.is-leaving .menu-home { transform:translateX(-100%); opacity:0;
  transition:transform .45s cubic-bezier(.5,0,.75,0), opacity .45s; }
.menu-card.menu-home { cursor:auto; touch-action:auto;  width:min(600px,100vw); max-width:none; height:100%; max-height:none; display:flex; flex-direction:column;
  gap:22px; padding:34px 44px; border:0; border-right:1px solid var(--line); border-radius:0; background:rgba(20,20,20,0.96); }
.menu-brand { display:flex; align-items:center; gap:9px; font-size:19px; font-weight:800; color:var(--gold); }
.menu-brand i { width:22px; height:22px; border-radius:50%; border:2.5px solid var(--gold); box-sizing:border-box;
  background:radial-gradient(circle at 30% 30%, transparent 45%, var(--gold) 47% 55%, transparent 57%); }
.menu-hero h1 { margin:0; font-size:82px; line-height:0.95; font-weight:900; letter-spacing:-0.05em; text-align:left; color:var(--gold); }
.menu-hero p { margin:8px 0 0; font-size:14px; font-weight:500; color:var(--muted); }
.menu-tabs { display:flex; gap:26px; border-bottom:1px solid var(--line); }
.menu .menu-tabs button { padding:0 0 12px; border:0; border-bottom:2px solid transparent; border-radius:0; background:none;
  font-size:16px; font-weight:700; color:var(--muted); margin-bottom:-1px; }
.menu .menu-tabs button:hover, .menu .menu-tabs button:focus-visible { background:none; color:#f2f2f2; }
.menu .menu-tabs [aria-selected=true] { color:var(--gold); border-bottom-color:var(--gold); background:none; }
.menu-pane { display:grid; gap:20px; align-content:start; }
.menu-pane[hidden] { display:none; }
/* A row of choice cards: a big title, a small note and a row of dots, like a level. */
.menu-cards { display:grid; grid-auto-flow:column; grid-auto-columns:1fr; gap:10px; margin:0; padding:0; border:0; }
.menu .menu-cards button { display:grid; justify-items:center; gap:4px; padding:14px 8px; font-size:20px; font-weight:800; }
.menu-cards button small { margin:0; text-align:center; }
.menu-dots { display:flex; gap:4px; }
.menu-dots span { width:6px; height:6px; border-radius:50%; background:#3a3a3a; }
.menu-dots span.on { background:#4ade80; }
.menu-actions { display:grid; grid-template-columns:1.3fr 1fr; gap:10px; }
.menu .menu-big { padding:17px; font-size:17px; }
.menu .menu-plain { background:transparent; }
/* The tutorial on the Learn tab. */
.menu-coach { display:flex; align-items:center; gap:14px; }
.menu-coach svg { display:block; width:52px; height:auto; flex:none; }
.menu-coach strong { display:block; font-size:18px; }
.menu-coach span { font-size:13px; font-weight:500; color:var(--muted); }
.menu-runs { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.menu .menu-runs button { padding:18px 16px; text-align:left; font-size:17px; }
.menu-lessons { display:flex; flex-wrap:wrap; gap:8px; }
.menu-lessons[hidden], .menu-note[hidden] { display:none; }
.menu .menu-lesson { display:flex; align-items:center; gap:8px; padding:8px 13px 8px 8px; font-size:14px; border-radius:999px; }
.menu-lesson b { display:grid; place-items:center; width:22px; height:22px; border-radius:50%; font-size:12px; background:#2c2c2c; }
.menu-lesson.bonus b { background:var(--gold-soft); color:var(--gold); }
.menu-note { margin:0; font-size:13px; font-weight:500; color:var(--muted); }
/* Sound, full screen and graphics. */
.menu-options { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; min-width:0; }
.menu .menu-graphics { padding:9px 14px; font-size:13px; text-align:center; }
.menu-sound { display:flex; align-items:center; gap:14px; margin-top:4px; }
.menu-sound button { flex:none; width:104px; padding:9px 0; font-size:13px; }
.menu-sound input { flex:1; min-width:0; accent-color:var(--gold); }
.menu-sound button.menu-icon { width:40px; padding:9px 0; display:flex; align-items:center; justify-content:center; }
`;

/**
 * The start, pause and result screens. The game does not run behind the pause screen, and while any of them
 * is open the menu keeps key presses to itself, so choosing a button never also plays the ball.
 */
export class Menu {
  private readonly element = document.createElement('div');
  private readonly title = document.createElement('div');
  private readonly pause: HTMLElement;
  private readonly result: HTMLElement;
  private readonly resultText: HTMLElement;
  private readonly resultDetails = document.createElement('div');
  private readonly showTab: (tab: 'play' | 'learn' | 'settings') => void;
  private readonly settings = document.createElement('div');
  private readonly learnBadge = document.createElement('span');
  private readonly lessonList = document.createElement('div');
  private readonly tutorialNote = document.createElement('p');
  /** Only in the tutorial, and only here, so it cannot be pressed by accident. */
  private readonly skipButton = button('Skip lesson', () => {
    this.actions.skipLesson();
    this.close();
  });
  private isTutorialDone = readTutorialDone();
  private lesson: LessonChoice = { index: 0, run: 'full' };
  private role: PlayerRole = 'setter';
  private difficulty: Difficulty = 'medium';
  private mode: GameMode = 'match';
  /** What the Mode cards say: against the CPU, or online. */
  private playMode: 'cpu' | OnlineMode = 'cpu';
  private readonly onlinePanel: OnlinePanel;
  private readonly modeCards: HTMLElement;
  /** The party this player is in. It stays while they look around the menu or play something else. */
  private party: LobbyView | null = null;
  /** Online, and someone else hosts: only the host can start a rematch. */
  isOnlineGuest = false;
  private readonly againButton: HTMLButtonElement;
  private readonly restartButton: HTMLButtonElement;
  /** Play was pressed on the start screen and the game is on its way: further presses do nothing. */
  private isLeaving = false;

  /** @param soundControl shown on the Settings tab and the pause screen */
  constructor(
    private readonly actions: MenuActions,
    private readonly soundControl: HTMLElement,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS + ONLINE_CSS;
    document.head.appendChild(style);

    // The Play tab: the mode (online comes later), the role, the opponents, then the big button.
    // The online modes swap the opponents and Play for the party: host one, or join one by its code.
    const cpuPart = document.createElement('div');
    this.onlinePanel = new OnlinePanel({
      host: () => this.actions.hostParty(this.playMode as OnlineMode),
      join: (code) => this.actions.joinParty(this.playMode as OnlineMode, code),
      leave: () => this.actions.leaveParty(),
      start: () => this.actions.startParty(),
    });
    const modes = cards('Mode', [
      { value: 'cpu' as const, title: 'vs CPU', note: 'You + CPU teammate' },
      { value: '1v1' as const, title: '1v1', note: 'Online, CPU teammates' },
      { value: '2v2' as const, title: '2v2', note: 'Online, 4 players' },
    ], this.playMode, (playMode) => {
      if (playMode !== this.playMode && this.playMode !== 'cpu' && this.party === null) {
        this.actions.leaveParty(); // stops an attempt to host or join. A party stays
        this.showOnlineStatus('');
      }
      this.playMode = playMode;
      cpuPart.hidden = playMode !== 'cpu';
      this.onlinePanel.element.hidden = playMode === 'cpu';
    });
    this.modeCards = modes;
    const roles = cards('Your role', [
      { value: 'setter' as const, title: 'Setter', note: 'Sets up the attack' },
      { value: 'spiker' as const, title: 'Spiker', note: 'Jumps and hits' },
    ], this.role, (role) => {
      this.role = role;
      this.actions.previewRole(role);
    });
    const difficulties = cards('Opponents', DIFFICULTIES.map((each) => ({
      value: each,
      title: each[0].toUpperCase() + each.slice(1),
      dots: DIFFICULTY_DOTS[each],
    })), this.difficulty, (difficulty) => (this.difficulty = difficulty));
    const play = button('Play vs CPU', () => this.start('match'), 'One set, first to 11');
    play.className = 'primary menu-big';
    const friends = button('Play with friends', () => this.modeCard(this.party?.mode ?? '1v1').click(), 'Online, 1v1 or 2v2');
    friends.className = 'menu-big';
    const actionRow = div('menu-actions', play, friends);
    cpuPart.className = 'menu-pane';
    cpuPart.append(difficulties, actionRow);
    // Practice is the debug tools' mode, so it only exists on the dev server.
    if (import.meta.env.DEV) {
      const practice = button('Practice', () => this.start('practice'), 'With all the testing tools');
      practice.className = 'menu-plain';
      cpuPart.append(practice);
    }
    this.onlinePanel.element.hidden = true;
    const playPane = div('menu-pane', modes, roles, cpuPart, this.onlinePanel.element);

    // The Learn tab: the coach, the two runs, then the single lessons once a run is done.
    const coach = div('menu-coach');
    coach.innerHTML = COACH_SVG;
    const coachText = document.createElement('div');
    const coachName = document.createElement('strong');
    coachName.textContent = `Tutorial with ${COACH_NAME}`;
    const coachNote = document.createElement('span');
    coachNote.textContent = 'Short lessons in slow motion that speed up as you get it.';
    coachText.append(coachName, coachNote);
    coach.append(coachText);
    const quickCount = LESSONS.filter((each) => each.isQuick).length;
    const mainCount = LESSONS.filter((each) => !each.isBonus).length;
    // The quick start skips what a volleyball player knows; the full course is for anyone new to the game.
    const quickStart = button('▶  Quick start', () => this.startLesson({ index: LESSONS.findIndex((each) => each.isQuick), run: 'quick' }),
      `${quickCount} lessons · you know volleyball`);
    quickStart.className = 'primary';
    const fullCourse = button('Full course', () => this.startLesson({ index: 0, run: 'full' }),
      `${mainCount} lessons · new to volleyball`);
    const lessonsLabel = label('Single lessons');
    this.lessonList.className = 'menu-lessons';
    this.lessonList.append(
      ...LESSONS.map(({ name, isBonus }, index) => lessonButton(isBonus ? '★' : String(index + 1), name, isBonus === true, () =>
        this.startLesson({ index, run: 'one' }),
      )),
    );
    this.tutorialNote.className = 'menu-note';
    this.tutorialNote.textContent = 'Finish the quick start or the full course to replay any lesson and try the bonus ones.';
    const learnPane = div('menu-pane', coach, div('menu-runs', quickStart, fullCourse),
      div('', lessonsLabel, this.lessonList, this.tutorialNote));

    // The Settings tab: the sound row moves here while the start screen is open.
    this.settings.append(label('Sound and graphics'));
    const settingsPane = div('menu-pane', this.settings);

    const panes = { play: playPane, learn: learnPane, settings: settingsPane };
    const tabRow = div('menu-tabs');
    tabRow.setAttribute('role', 'tablist');
    const tabButtons = (Object.keys(panes) as (keyof typeof panes)[]).map((key) => {
      const tab = button(key[0].toUpperCase() + key.slice(1), () => this.showTab(key));
      tab.setAttribute('role', 'tab');
      if (key === 'learn') tab.append(this.learnBadge);
      return tab;
    });
    tabRow.append(...tabButtons);
    this.showTab = (tab) => {
      (Object.keys(panes) as (keyof typeof panes)[]).forEach((key, index) => {
        panes[key].hidden = key !== tab;
        tabButtons[index].setAttribute('aria-selected', String(key === tab));
      });
      panes[tab].querySelector<HTMLElement>('.primary')?.focus(); // so Enter is enough
    };
    this.learnBadge.className = 'menu-badge';
    this.learnBadge.textContent = 'START HERE';

    const brand = div('menu-brand', document.createElement('i'));
    brand.append('beachball');
    const hero = div('menu-hero');
    const heading = document.createElement('h1');
    heading.textContent = 'BEACH';
    const tagline = document.createElement('p');
    tagline.textContent = 'Two-on-two volleyball on the sand';
    hero.append(heading, tagline);
    this.title.className = 'menu-card menu-home';
    this.title.append(brand, hero, tabRow, playPane, learnPane, settingsPane);
    this.showTutorialState();

    const resume = button('Resume', () => this.close());
    resume.className = 'primary';
    this.restartButton = button('Restart', () => this.start(this.mode));
    this.pause = card(
      'Paused',
      resume,
      this.restartButton,
      this.skipButton,
      button('Main menu', () => this.quit()),
    );
    const again = button('Play again', () => (this.mode === 'online' ? this.actions.startParty() : this.start(this.mode)));
    again.className = 'primary';
    this.againButton = again;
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

  /** The online lobby, or null for the buttons to host or join one. */
  showLobby(view: LobbyView | null): void {
    this.party = view;
    this.onlinePanel.show(view);
    // A party is for one kind of match, so the other card waits until it is over.
    for (const mode of ['1v1', '2v2'] as const) this.modeCard(mode).disabled = view !== null && view.mode !== mode;
    if (view && this.playMode !== 'cpu') this.modeCard(view.mode).click();
  }

  private modeCard(mode: OnlineMode): HTMLButtonElement {
    return this.modeCards.querySelectorAll('button')[mode === '1v1' ? 1 : 2];
  }

  /** How many people have the game open, or null while that is not known. */
  showPlayerCount(online: number | null): void {
    this.onlinePanel.showPlayerCount(online);
  }

  /** A line under the online buttons: what is happening, or what went wrong. */
  showOnlineStatus(text: string, isError = false): void {
    this.onlinePanel.showStatus(text, isError);
  }

  /** The host started the online match: off to the game, the same way as Play. */
  startOnline(): void {
    // After the match this player comes back to the party, wherever in the menu the start found them.
    if (this.party) this.modeCard(this.party.mode).click();
    this.showTab('play');
    this.start('online');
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

  /** The start screen is open, with the character beside it. */
  get isTitleOpen(): boolean {
    return this.isOpen && this.title.isConnected;
  }

  /** The layer over the game: a press on it, outside every card, reaches nothing else. */
  get surface(): HTMLElement {
    return this.element;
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

  /** Before the first run the Learn tab is the suggested start, and it has no single lessons yet. */
  private showTutorialState(): void {
    this.lessonList.hidden = !this.isTutorialDone;
    this.tutorialNote.hidden = this.isTutorialDone;
    this.learnBadge.hidden = this.isTutorialDone;
    this.showTab(this.isTutorialDone ? 'play' : 'learn');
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
    if (this.isLeaving) {
      if (mode === 'online') this.mode = mode; // the host started while this player was on the way to another game
      return;
    }
    this.mode = mode;
    const go = (): void => {
      this.isLeaving = false;
      this.element.classList.remove('is-leaving');
      if (this.actions.start(this.mode, this.role, this.difficulty, this.lesson)) this.close();
      else this.showTitle();
    };
    if (!this.isTitleOpen) {
      go(); // Restart and Play again go straight back in
      return;
    }
    this.isLeaving = true;
    this.element.classList.add('is-leaving');
    (document.activeElement as HTMLElement | null)?.blur();
    this.actions.leaveTitle(this.loadingInfo(mode), go);
  }

  /** What the loading screen says is starting. */
  private loadingInfo(mode: GameMode): LoadingInfo {
    const role = capitalized(this.role);
    if (mode === 'match') return { mode: 'vs CPU', detail: `${role} · ${capitalized(this.difficulty)} opponents` };
    if (mode === 'practice') return { mode: 'Practice', detail: role };
    if (mode === 'online') return { mode: `${this.playMode} Online`, detail: role };
    const { index, run } = this.lesson;
    const name = run === 'quick' ? 'Quick start' : run === 'full' ? 'Full course' : LESSONS[index].name;
    return { mode: name, detail: `Tutorial with ${COACH_NAME}` };
  }

  private quit(): void {
    this.actions.quit();
    this.open(this.title);
  }

  private open(screen: HTMLElement): void {
    this.skipButton.hidden = this.mode !== 'tutorial';
    // Online the game goes on behind the pause screen, so there is no restarting it from there.
    this.restartButton.hidden = this.mode === 'online';
    this.againButton.hidden = this.mode === 'online' && this.isOnlineGuest;
    const previous = this.isOpen ? this.element.firstElementChild : null;
    const from = previous?.getBoundingClientRect() ?? null;
    // There is only one sound row, so it moves along: to the Settings tab, or to the bottom of a card.
    (screen === this.title ? this.settings : screen).append(this.soundControl);
    this.element.replaceChildren(screen);
    this.element.hidden = false;
    (screen.querySelector<HTMLElement>('.menu-pane:not([hidden]) .primary') ?? screen.querySelector<HTMLElement>('.primary'))?.focus(); // so Enter is enough
    if (from && screen !== previous && screen !== this.title && previous !== this.title) morph(from, screen);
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

function capitalized(text: string): string {
  return text[0].toUpperCase() + text.slice(1);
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
  element.className = isBonus ? 'menu-lesson bonus' : 'menu-lesson';
  const mark = document.createElement('b');
  mark.textContent = badge;
  element.append(mark, name);
  element.title = isBonus ? `Bonus lesson: ${name}` : `Lesson ${badge}: ${name}`;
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

function div(className: string, ...content: HTMLElement[]): HTMLDivElement {
  const element = document.createElement('div');
  element.className = className;
  element.append(...content);
  return element;
}

function label(text: string): HTMLElement {
  const element = document.createElement('p');
  element.className = 'menu-label';
  element.textContent = text;
  return element;
}

interface CardOption<T> {
  value: T;
  title: string;
  note?: string;
  /** How hard, out of five, shown as dots. */
  dots?: number;
  /** Shown, but not open yet. */
  isSoon?: boolean;
}

/** A labeled row of cards of which exactly one is chosen. */
function cards<T extends string>(heading: string, options: readonly CardOption<T>[], initial: T, onChoose: (option: T) => void): HTMLElement {
  const row = document.createElement('fieldset');
  row.className = 'menu-cards';
  const choose = (chosen: T): void => {
    buttons.forEach((each, index) => each.setAttribute('aria-pressed', String(options[index].value === chosen)));
    onChoose(chosen);
  };
  const buttons = options.map(({ value, title, note, dots, isSoon }) => {
    const element = button(title, () => choose(value), isSoon ? `${note ?? ''} · soon` : note);
    element.disabled = isSoon === true;
    if (dots !== undefined) {
      const meter = div('menu-dots');
      for (let index = 0; index < 5; index += 1) {
        const dot = document.createElement('span');
        if (index < dots) dot.className = 'on';
        meter.append(dot);
      }
      element.append(meter);
    }
    return element;
  });
  choose(initial);
  row.append(...buttons);
  return div('', label(heading), row);
}

function card(heading: string, ...content: HTMLElement[]): HTMLElement {
  const element = document.createElement('div');
  element.className = 'menu-card';
  const title = document.createElement('h1');
  title.textContent = heading;
  element.append(title, ...content);
  return element;
}
