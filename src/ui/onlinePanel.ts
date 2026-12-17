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

  constructor(private readonly actions: OnlineActions) {
    this.element.className = 'online';
    const hostButton = document.createElement('button');
    hostButton.className = 'primary menu-big';
    hostButton.textContent = 'Host a party';
    hostButton.append(small('Get a code to send to your friends'));
    hostButton.addEventListener('click', () => {
      this.showStatus('Getting a party code…');
      this.actions.host();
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
      this.showStatus('Joining…');
      this.actions.join(code);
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
    this.element.append(this.outside, this.lobby, this.status);
    this.show(null);
  }

  /** The lobby, or null for the host and join buttons. */
  show(view: LobbyView | null): void {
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
    leave.textContent = 'Leave party';
    leave.className = 'menu-plain';
    leave.addEventListener('click', () => this.actions.leave());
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
