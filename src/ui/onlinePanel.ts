import { cleanPartyCode, isPartyCode } from '../net/connection';
import { OnlineMode, Seat } from '../net/online';

/** What the lobby shows. */
export interface LobbyView {
  mode: OnlineMode;
  /** Null until the connection server gave the host its code. */
  code: string | null;
  seats: Seat[];
  isHost: boolean;
  canStart: boolean;
}

export interface OnlineActions {
  host(): void;
  join(code: string): void;
  leave(): void;
  start(): void;
}

export const ONLINE_CSS = `
.online { display:grid; gap:12px; }
.online[hidden], .online-status[hidden] { display:none; }
.online-join { display:grid; grid-template-columns:1fr auto; gap:10px; }
.menu .online-join input { min-width:0; box-sizing:border-box; padding:12px 14px; border-radius:10px; border:1px solid var(--line);
  background:#1f1f1f; color:#f2f2f2; font:800 18px/1 system-ui,'Segoe UI',sans-serif; letter-spacing:0.25em; text-transform:uppercase; }
.menu .online-join input:focus { outline:none; border-color:var(--gold); }
.online-or { text-align:center; font-size:12px; font-weight:700; letter-spacing:0.12em; color:var(--muted); }
.online-code { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 16px; border-radius:12px;
  border:1px solid var(--gold); background:var(--gold-soft); }
.online-code strong { font-size:30px; font-weight:900; letter-spacing:0.2em; color:var(--gold); }
.online-code small { display:block; font-size:11px; font-weight:700; letter-spacing:0.12em; color:var(--muted); }
.menu .online-code button { padding:8px 12px; font-size:13px; }
.online-teams { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.online-team { display:grid; gap:6px; padding:10px; border-radius:12px; border:1px solid var(--line); background:#1a1a1a; }
.online-team b { font-size:11px; letter-spacing:0.12em; color:var(--muted); }
.online-seat { display:flex; justify-content:space-between; gap:8px; padding:8px 10px; border-radius:8px; background:#222; font-size:14px; }
.online-seat span:last-child { color:var(--muted); }
.online-seat.is-you { outline:1px solid var(--gold); }
.online-seat.is-you span:last-child { color:var(--gold); }
.online-seat.is-waiting span:last-child { animation:online-wait 1.2s ease-in-out infinite; }
@keyframes online-wait { 50% { opacity:0.35; } }
.online-count { display:flex; align-items:center; gap:8px; font-size:13px; font-weight:700; color:#f2f2f2; font-variant-numeric:tabular-nums; }
.online-count[hidden], .online-attempt[hidden], .online-attempt button[hidden] { display:none; }
.online-count i { width:8px; height:8px; border-radius:50%; background:var(--gold); box-shadow:0 0 0 3px var(--gold-soft); }
.online-count.is-unknown { color:var(--muted); font-weight:500; }
.online-count.is-unknown i { background:none; border:1.5px solid var(--muted); box-sizing:border-box; box-shadow:none; }
.online-attempt { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.menu .online-attempt button { flex:none; padding:8px 14px; font-size:13px; }
.menu .online-join input:disabled { opacity:0.45; }
.online-status { margin:0; font-size:13px; font-weight:500; color:var(--muted); }
.online-status.is-error { color:#ff9b8a; }
`;

const ROLE_NAMES = { setter: 'Setter', spiker: 'Spiker' };

/**
 * The online part of the Play tab: host a party or join one by its code, then the lobby with the party code,
 * who plays where, and Start for the host once everyone is there.
 */
export class OnlinePanel {
  readonly element = document.createElement('div');
  private readonly outside = document.createElement('div');
  private readonly lobby = document.createElement('div');
  private readonly status = document.createElement('p');
  private readonly codeInput = document.createElement('input');
  private readonly count = document.createElement('div');
  /** The line about an attempt to host or join, with Cancel while it goes on and Retry after it failed. */
  private readonly attemptRow = document.createElement('div');
  private readonly cancelButton = document.createElement('button');
  private readonly retryButton = document.createElement('button');
  /** What Retry does again, or null if the last thing that happened was not an attempt. */
  private attempt: (() => void) | null = null;
  private isBusy = false;

  constructor(private readonly actions: OnlineActions) {
    this.element.className = 'online';
    const hostButton = document.createElement('button');
    hostButton.className = 'primary menu-big';
    hostButton.textContent = 'Host a party';
    hostButton.append(small('Get a code to send to your friends'));
    hostButton.addEventListener('click', () => {
      this.begin('Getting a party code…', () => this.actions.host());
    });
    const or = document.createElement('div');
    or.className = 'online-or';
    or.textContent = 'OR JOIN ONE';
    this.codeInput.placeholder = 'CODE';
    this.codeInput.setAttribute('aria-label', 'Party code');
    this.codeInput.maxLength = 8;
    this.codeInput.addEventListener('input', () => (this.codeInput.value = cleanPartyCode(this.codeInput.value)));
    const join = (): void => {
      const code = cleanPartyCode(this.codeInput.value);
      if (!isPartyCode(code)) {
        this.showStatus('A party code has 5 letters and numbers.', true);
        return;
      }
      this.begin('Joining…', () => this.actions.join(code));
    };
    this.codeInput.addEventListener('keydown', (event) => {
      if (event.code === 'Enter') join();
    });
    const joinButton = document.createElement('button');
    joinButton.textContent = 'Join';
    joinButton.addEventListener('click', join);
    const joinRow = document.createElement('div');
    joinRow.className = 'online-join';
    joinRow.append(this.codeInput, joinButton);
    this.outside.className = 'online';
    this.outside.append(hostButton, or, joinRow);
    this.lobby.className = 'online';
    this.status.className = 'online-status';
    this.cancelButton.textContent = 'Cancel';
    this.cancelButton.addEventListener('click', () => {
      this.actions.leave();
      this.attempt = null;
      this.showStatus('');
    });
    this.retryButton.textContent = 'Retry';
    this.retryButton.addEventListener('click', () => this.attempt?.());
    this.attemptRow.className = 'online-attempt';
    this.attemptRow.append(this.status, this.cancelButton, this.retryButton);
    this.count.className = 'online-count';
    this.count.hidden = true;
    this.element.append(this.count, this.outside, this.lobby, this.attemptRow);
    this.show(null);
    this.showStatus('');
  }

  /** The lobby, or null for the host and join buttons. */
  show(view: LobbyView | null): void {
    this.setBusy(false);
    if (view !== null) this.attempt = null;
    this.outside.hidden = view !== null;
    this.lobby.hidden = view === null;
    if (view === null) return;
    const codeBox = document.createElement('div');
    codeBox.className = 'online-code';
    const codeText = document.createElement('div');
    codeText.append(small('PARTY CODE'));
    const code = document.createElement('strong');
    code.textContent = view.code ?? '·····';
    codeText.append(code);
    codeBox.append(codeText);
    if (view.code) {
      const copy = document.createElement('button');
      copy.textContent = 'Copy';
      copy.addEventListener('click', () => {
        void navigator.clipboard?.writeText(view.code ?? '').then(() => (copy.textContent = 'Copied'));
      });
      codeBox.append(copy);
    }
    const teams = document.createElement('div');
    teams.className = 'online-teams';
    // Your own team first, on the left.
    const yours = view.seats.find((seat) => seat.isYou)?.player ?? 0;
    const order = yours < 2 ? [[0, 1], [2, 3]] : [[2, 3], [0, 1]];
    order.forEach((players, index) => {
      const team = document.createElement('div');
      team.className = 'online-team';
      const name = document.createElement('b');
      name.textContent = index === 0 ? 'YOUR TEAM' : 'OPPONENTS';
      team.append(name, ...players.map((player) => seatRow(view.seats[player])));
      teams.append(team);
    });
    const leave = document.createElement('button');
    leave.textContent = view.isHost ? 'Disband party' : 'Leave party';
    leave.className = 'menu-plain';
    leave.addEventListener('click', () => {
      this.actions.leave();
      this.showStatus('');
    });
    const children: HTMLElement[] = [codeBox, teams];
    if (view.isHost) {
      const start = document.createElement('button');
      start.className = 'primary menu-big';
      start.textContent = 'Start match';
      start.disabled = !view.canStart;
      start.append(small(view.canStart ? 'Everyone is here' : 'Waiting for players…'));
      start.addEventListener('click', () => this.actions.start());
      children.push(div('menu-actions', start, leave));
    } else {
      children.push(div('menu-actions', paragraph('Waiting for the host to start…'), leave));
    }
    this.lobby.replaceChildren(...children);
    this.showStatus('');
  }

  showStatus(text: string, isError = false): void {
    this.status.textContent = text;
    this.status.classList.toggle('is-error', isError);
    this.status.hidden = text === '';
    if (isError) this.setBusy(false);
    this.retryButton.hidden = !isError || this.attempt === null;
    this.attemptRow.hidden = text === '';
  }

  /** The number from the server, or null while there is none. Never called if the game was built without a server. */
  showPlayerCount(online: number | null): void {
    const text = online === null ? 'Player count unavailable' : `${online.toLocaleString('en')} ${online === 1 ? 'Player' : 'Players'} Online`;
    this.count.hidden = false;
    this.count.classList.toggle('is-unknown', online === null);
    this.count.replaceChildren(document.createElement('i'), text);
  }

  /** One attempt at a time: until it works, fails or is cancelled, only Cancel can be pressed here. */
  private begin(text: string, run: () => void): void {
    if (this.isBusy) return;
    run(); // first, because it closes whatever was there before
    this.attempt = () => this.begin(text, run);
    this.showStatus(text);
    this.setBusy(true);
    this.cancelButton.focus();
  }

  private setBusy(isBusy: boolean): void {
    this.isBusy = isBusy;
    this.cancelButton.hidden = !isBusy;
    this.codeInput.disabled = isBusy;
    for (const button of this.outside.querySelectorAll('button')) button.disabled = isBusy;
  }
}

function seatRow(seat: Seat): HTMLElement {
  const row = document.createElement('div');
  row.className = 'online-seat';
  row.classList.toggle('is-you', seat.isYou);
  row.classList.toggle('is-waiting', seat.name === null);
  const role = document.createElement('span');
  role.textContent = ROLE_NAMES[seat.role];
  const who = document.createElement('span');
  who.textContent = seat.name ?? 'Waiting…';
  row.append(role, who);
  return row;
}

function small(text: string): HTMLElement {
  const element = document.createElement('small');
  element.textContent = text;
  return element;
}

function paragraph(text: string): HTMLElement {
  const element = document.createElement('p');
  element.className = 'online-status';
  element.textContent = text;
  return element;
}

function div(className: string, ...content: HTMLElement[]): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  element.append(...content);
  return element;
}
