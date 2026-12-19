import { ActionCommand } from '../gameplay/commands';
import { PlayerRole } from '../gameplay/playerState';
import { CONNECT_TIMEOUT_MS, GuestPeer, HostPeer, Link, NO_SERVER } from './connection';
import { Patch, applyPatch, diff } from './delta';
import type { Encoded } from './snapshot';

/**
 * A game over the internet. The host's game is the real one: it runs everything, with the guests' players steered
 * by the commands they send, and sends everyone the state about 30 times a second. A guest only draws that state
 * and sends its commands.
 *
 * The four players are numbered as on the host: 0 the host, 1 its teammate, 2 and 3 the other team.
 * 1v1: the host and one guest (2), each with a CPU teammate. 2v2: four people.
 *
 * A party outlives its matches. `start` and `end` are about a match; only `bye`, or the link closing, ends the party
 * for a guest. The party lives on the host's machine, so it is gone when the host leaves.
 */
export type OnlineMode = '1v1' | '2v2';

/** One place on the court in the lobby. */
export interface Seat {
  player: number;
  role: PlayerRole;
  /** Who plays it: 'You', 'Host', 'Player 2'..., 'CPU', or null while it waits for someone. */
  name: string | null;
  isYou: boolean;
}

/** The input a guest sends: where it wants to go, the block key, and the keys pressed since the last one. */
export interface RemoteInput {
  x: number;
  z: number;
  block: boolean;
  presses: ActionCommand[];
}

type Message =
  | { t: 'hello'; role: PlayerRole }
  | { t: 'lobby'; mode: OnlineMode; code: string; seats: Seat[] }
  | { t: 'start'; you: number; roles: PlayerRole[] }
  | { t: 'snap'; s: Patch; e: Encoded }
  | { t: 'stats'; s: unknown }
  | { t: 'in'; x: number; z: number; b: boolean; p: ActionCommand[] }
  /** The match is over for everyone, the party is not. */
  | { t: 'end'; why: string }
  /** From a guest: it left the match, but stays in the party. */
  | { t: 'quit' }
  | { t: 'full' }
  | { t: 'bye'; why: string };

const HOST_LEFT = 'The host left the game.';
/** A guest that fell behind (a frozen tab) skips to the latest few snapshots. */
const MAX_WAITING_SNAPSHOTS = 6;

const GUEST_SEATS: Record<OnlineMode, readonly number[]> = { '1v1': [2], '2v2': [1, 2, 3] };
const other = (role: PlayerRole): PlayerRole => (role === 'setter' ? 'spiker' : 'setter');

interface Guest {
  link: Link;
  role: PlayerRole;
  player: number;
  input: RemoteInput;
  /** The last state sent to it, which the next one is compared with. Null sends everything. */
  sent: Encoded;
}

/** The host's side: the party, its lobby, and the links to the guests during the game. */
export class OnlineHost {
  readonly isHost = true;
  code: string | null = null;
  onChange: () => void = () => {};
  /** A guest left the party, or only the match, while one was going on. */
  onGuestGone: (message: string) => void = () => {};
  onError: (message: string) => void = () => {};
  private readonly peer: HostPeer;
  private readonly guests: Guest[] = [];
  /** A match is going on, or its result is still being shown. */
  isStarted = false;
  private readonly timeout: number;
  private isClosing = false;

  constructor(
    readonly mode: OnlineMode,
    private role: PlayerRole,
  ) {
    this.peer = new HostPeer(() => (this.isStarted ? 0 : this.freeSeats().length));
    this.peer.onError = (message) => {
      if (!this.isClosing) this.onError(message);
    };
    this.timeout = window.setTimeout(() => {
      if (!this.isClosing) this.onError(NO_SERVER);
    }, CONNECT_TIMEOUT_MS);
    void this.peer.ready.then((code) => {
      window.clearTimeout(this.timeout);
      this.code = code;
      if (!this.isClosing) this.onChange();
    }, () => {});
    this.peer.onGuest = (link) => this.welcome(link);
  }

  setRole(role: PlayerRole): void {
    this.role = role;
    this.sendLobby();
  }

  /** Everyone is there. */
  get isFull(): boolean {
    return this.freeSeats().length === 0;
  }

  /** The roles of the four players, in the host's order. */
  get roles(): PlayerRole[] {
    // The host and the guest on the other team pick; their teammates, person or CPU, take the other role.
    const across = this.guests.find((guest) => guest.player === 2)?.role ?? 'spiker';
    return [this.role, other(this.role), across, other(across)];
  }

  /** The lobby, as this machine sees it. */
  seats(forPlayer = 0): Seat[] {
    const roles = this.roles;
    return [0, 1, 2, 3].map((player) => {
      const guest = this.guests.find((each) => each.player === player);
      const isPerson = player === 0 || GUEST_SEATS[this.mode].includes(player);
      const name = player === 0 ? 'Host' : guest ? `Player ${player + 1}` : isPerson ? null : 'CPU';
      return { player, role: roles[player], name: player === forPlayer ? 'You' : name, isYou: player === forPlayer };
    });
  }

  /** Which players the guests play. */
  get remotePlayers(): number[] {
    return this.guests.map((guest) => guest.player);
  }

  /** The latest input of the guest playing `player`, and the round trip to it in seconds. */
  inputOf(player: number): { input: RemoteInput; roundTrip: number } | null {
    const guest = this.guests.find((each) => each.player === player);
    return guest ? { input: guest.input, roundTrip: guest.link.roundTrip } : null;
  }

  /** Starts a match, the first or the next one. False if someone is missing. */
  start(): boolean {
    if (!this.isFull) return false;
    this.isStarted = true;
    const roles = this.roles;
    for (const guest of this.guests) {
      guest.sent = null;
      guest.input = { x: 0, z: 0, block: false, presses: [] };
      guest.link.send({ t: 'start', you: guest.player, roles } satisfies Message);
    }
    return true;
  }

  /** Everyone back to the lobby. The party stays as it is. */
  endMatch(why: string): void {
    if (!this.isStarted) return;
    this.isStarted = false;
    this.sendLobby(); // first, because showing the lobby clears the line under it
    for (const guest of this.guests) guest.link.send({ t: 'end', why } satisfies Message);
  }

  /** Sends each guest what changed since the last one it got. `state` must be new data every time. */
  sendSnapshot(state: Encoded, events: Encoded): void {
    if (!this.isStarted) return; // only this machine still shows the result
    const patches = new Map<Encoded, Patch>(); // guests that are up to date share the same one
    for (const guest of this.guests) {
      if (guest.link.isCongested) continue; // skipped, so a slow connection catches up instead of falling behind
      let patch = patches.get(guest.sent);
      if (patch === undefined) patches.set(guest.sent, (patch = diff(guest.sent, state)));
      guest.sent = state;
      guest.link.send({ t: 'snap', s: patch, e: events } satisfies Message);
    }
  }

  sendStats(stats: unknown): void {
    for (const guest of this.guests) guest.link.send({ t: 'stats', s: stats } satisfies Message);
  }

  /** Ends the party. From here on it reports nothing, so it cannot disturb whatever comes after it. */
  close(why = HOST_LEFT): void {
    if (this.isClosing) return;
    this.isClosing = true;
    window.clearTimeout(this.timeout);
    for (const guest of this.guests) guest.link.send({ t: 'bye', why } satisfies Message);
    window.setTimeout(() => this.peer.close(), 200); // so the goodbyes go out first
  }

  private freeSeats(): number[] {
    return GUEST_SEATS[this.mode].filter((player) => !this.guests.some((guest) => guest.player === player));
  }

  private welcome(link: Link): void {
    if (this.isClosing) return link.close();
    const player = this.freeSeats()[0];
    const guest: Guest = { link, role: 'spiker', player, input: { x: 0, z: 0, block: false, presses: [] }, sent: null };
    this.guests.push(guest);
    link.onMessage = (data) => {
      const message = data as Message;
      if (message.t === 'hello') {
        guest.role = message.role;
        this.sendLobby();
      } else if (message.t === 'in') {
        guest.input.x = message.x;
        guest.input.z = message.z;
        guest.input.block = message.b;
        guest.input.presses.push(...message.p);
      } else if (message.t === 'quit' && this.isStarted) {
        this.onGuestGone(`Player ${player + 1} left the match.`);
      }
    };
    link.onClose = () => {
      this.guests.splice(this.guests.indexOf(guest), 1);
      if (this.isClosing) return;
      if (this.isStarted) this.onGuestGone(`Player ${player + 1} left the party.`);
      else this.sendLobby();
    };
    this.sendLobby();
  }

  private sendLobby(): void {
    if (this.code === null) return;
    for (const guest of this.guests) {
      guest.link.send({ t: 'lobby', mode: this.mode, code: this.code, seats: this.seats(guest.player) } satisfies Message);
    }
    this.onChange();
  }
}

/** A guest's side: the link to the host, the lobby it shows, and the snapshots it receives. */
export class OnlineGuest {
  readonly isHost = false;
  mode: OnlineMode | null = null;
  code: string;
  seats: Seat[] = [];
  onChange: () => void = () => {};
  onStart: (you: number, roles: PlayerRole[]) => void = () => {};
  /** The host ended the match. The party goes on. */
  onEnd: (message: string) => void = () => {};
  /** The host is gone, or the party could not be joined. */
  onLeft: (message: string) => void = () => {};
  /** Snapshots received since the last frame took them, oldest first. */
  readonly snapshots: { state: Encoded; events: Encoded }[] = [];
  stats: unknown = null;
  private latest: Encoded = null; // the last full state, which the next patch changes
  private link: Link | null = null;
  private readonly peer: GuestPeer;
  private isClosing = false;
  /** A match is going on, or its result is still being shown. */
  isStarted = false;
  private readonly timeout: number;

  constructor(code: string, private role: PlayerRole) {
    this.code = code;
    this.peer = new GuestPeer(code);
    // One limit for the whole way in, until the host answers with the lobby. After it, a late answer finds nobody.
    this.timeout = window.setTimeout(() => this.onLeft(this.peer.stuckAt), CONNECT_TIMEOUT_MS);
    this.peer.link.then(
      (link) => {
        if (this.isClosing) return link.close();
        this.link = link;
        link.send({ t: 'hello', role: this.role } satisfies Message);
        link.onMessage = (data) => this.receive(data as Message);
        link.onClose = () => {
          if (!this.isClosing) this.onLeft(HOST_LEFT);
        };
      },
      (error: Error) => {
        if (!this.isClosing) this.onLeft(error.message);
      },
    );
  }

  get isConnected(): boolean {
    return this.link !== null && this.mode !== null;
  }

  setRole(role: PlayerRole): void {
    this.role = role;
    this.link?.send({ t: 'hello', role } satisfies Message);
  }

  /** The round trip to the host, in seconds. */
  get roundTrip(): number {
    return this.link?.roundTrip ?? 0;
  }

  sendInput(x: number, z: number, block: boolean, presses: ActionCommand[]): void {
    this.link?.send({ t: 'in', x, z, b: block, p: presses } satisfies Message);
  }

  /** Leaves the match but not the party. */
  quitMatch(): void {
    if (!this.isStarted) return;
    this.isStarted = false;
    this.link?.send({ t: 'quit' } satisfies Message);
  }

  /** Leaves the party, or stops joining it. */
  close(): void {
    this.isClosing = true;
    window.clearTimeout(this.timeout);
    this.link?.close();
    this.peer.close();
  }

  private receive(message: Message): void {
    if (this.isClosing) return;
    if (message.t === 'lobby') {
      window.clearTimeout(this.timeout);
      this.mode = message.mode;
      this.code = message.code;
      this.seats = message.seats;
      this.onChange();
    } else if (message.t === 'start') {
      this.isStarted = true;
      this.stats = null;
      this.snapshots.length = 0;
      this.latest = null;
      this.onStart(message.you, message.roles);
    } else if (message.t === 'end') {
      if (!this.isStarted) return; // this player ended it
      this.isStarted = false;
      this.onEnd(message.why);
    } else if (message.t === 'snap') {
      if (!this.isStarted) return;
      this.latest = applyPatch(this.latest, message.s);
      this.snapshots.push({ state: this.latest, events: message.e });
      if (this.snapshots.length > MAX_WAITING_SNAPSHOTS) this.snapshots.shift();
    } else if (message.t === 'stats') {
      this.stats = message.s;
    } else if (message.t === 'full') {
      this.isClosing = true;
      this.onLeft('That party is full.');
    } else if (message.t === 'bye') {
      this.isClosing = true;
      this.onLeft(message.why);
    }
  }
}

export type OnlineSession = OnlineHost | OnlineGuest;
