import { PlayerRole } from '../gameplay/playerState';

/** match: just the game. practice: the same game with the debug tools, no score and no automatic next serve. */
export type GameMode = 'match' | 'practice';

interface MenuActions {
  start(mode: GameMode, role: PlayerRole): void;
  quit(): void;
}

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
.menu button:focus-visible { outline:3px solid #7fe3ff; outline-offset:2px; }
.menu button small { display:block; margin-top:2px; font-size:12px; font-weight:500; opacity:0.75; }
.menu .primary, .menu [aria-pressed=true] { background:#ffe066; color:#101828; }
.menu .primary:hover, .menu [aria-pressed=true]:hover { background:#ffeb99; }
.menu-roles { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px; }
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
  private readonly roleButtons: Record<PlayerRole, HTMLButtonElement>;
  private role: PlayerRole = 'setter';
  private mode: GameMode = 'match';

  constructor(private readonly actions: MenuActions) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    this.roleButtons = {
      setter: button('Setter', () => this.chooseRole('setter')),
      spiker: button('Spiker', () => this.chooseRole('spiker')),
    };
    const roles = document.createElement('div');
    roles.className = 'menu-roles';
    roles.append(this.roleButtons.setter, this.roleButtons.spiker);

    const play = button('Play', () => this.start('match'), 'First to 11, with a CPU teammate');
    const resume = button('Resume', () => this.close());
    play.className = resume.className = 'primary';
    this.title = card('Beachball', roles, play, button('Practice', () => this.start('practice'), 'With all the testing tools'));
    this.pause = card(
      'Paused',
      resume,
      button('Restart', () => this.start(this.mode)),
      button('Main menu', () => this.quit()),
    );
    const again = button('Play again', () => this.start(this.mode));
    again.className = 'primary';
    this.result = card('', this.resultDetails, again, button('Main menu', () => this.quit()));
    this.resultText = this.result.firstElementChild as HTMLElement;

    this.element.className = 'menu';
    document.body.appendChild(this.element);
    this.chooseRole(this.role);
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

  get isPaused(): boolean {
    return this.isOpen && this.pause.isConnected;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  private chooseRole(role: PlayerRole): void {
    this.role = role;
    this.roleButtons.setter.setAttribute('aria-pressed', String(role === 'setter'));
    this.roleButtons.spiker.setAttribute('aria-pressed', String(role === 'spiker'));
  }

  private start(mode: GameMode): void {
    this.mode = mode;
    this.actions.start(mode, this.role);
    this.close();
  }

  private quit(): void {
    this.actions.quit();
    this.open(this.title);
  }

  private open(screen: HTMLElement): void {
    this.element.replaceChildren(screen);
    this.element.hidden = false;
    screen.querySelector<HTMLElement>('.primary')?.focus(); // so Enter is enough
  }

  private close(): void {
    this.element.hidden = true;
  }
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

function card(heading: string, ...content: HTMLElement[]): HTMLElement {
  const element = document.createElement('div');
  element.className = 'menu-card';
  const title = document.createElement('h1');
  title.textContent = heading;
  element.append(title, ...content);
  return element;
}
