import { ActionCommand } from '../gameplay/commands';
import { PlayerRole } from '../gameplay/playerState';
import { CONNECT_TIMEOUT_MS, GuestPeer, HostPeer, Link, NO_SERVER } from './connection';
import { Patch, applyPatch, diff } from './delta';
import { Playback } from './playback';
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

/** A guest's newest input: where it wants to go, the block key, and the keys pressed since the last frame. */
export interface RemoteInput {
  x: number;
  z: number;
  block: boolean;
  /** With the seconds since the picture the guest pressed it on. */
  presses: { command: ActionCommand; age: number }[];
  /** How old the picture is that the guest plays on, in seconds. */
  delay: number;
}

/** A press as a guest sends it: its number, and the moment of the host's game that was on screen. */
type SentPress = [number: number, command: ActionCommand, shownAt: number];

/**
 * The input of a guest: `m` match, `n` its number, `g` the guest's clock, `v` the moment of the host's game on its
 * screen, `a` the newest snapshot it has. `p` repeats every press until the host has it.
 */
interface InputMessage {
  t: 'in';
  m: number;
  n: number;
  g: number;
  v: number;
  a: number;
  x: number;
  z: number;
  b: boolean;
  p: SentPress[];
}

/**
 * A snapshot: `m` match, `n` its number, `at` the host's clock, `b` the snapshot that `s` changes (0 = it has everything).
 * `e` repeats every event, with the snapshot it belongs to, until the guest has it. `g` is the guest's clock up to
 * which its input is in this state, `k` the last of its presses that arrived.
 */
interface SnapshotMessage {
  t: 'snap';
  m: number;
  n: number;
  at: number;
  b: number;
  s: Patch;
  e: [snapshot: number, events: Encoded[]][];
  g: number | null;
  k: number;
}

/** A snapshot as the guest's game gets it. */
export interface ReceivedSnapshot {
  state: Encoded;
  events: Encoded[];
  sentAt: number;
}

type Message =
  | { t: 'hello'; role: PlayerRole }
  | { t: 'lobby'; mode: OnlineMode; code: string; seats: Seat[] }
  | { t: 'start'; m: number; you: number; roles: PlayerRole[] }
  | SnapshotMessage
  | { t: 'stats'; s: unknown }
  | InputMessage
  /** The match is over for everyone, the party is not. */
  | { t: 'end'; why: string }
  /** From a guest: it left the match, but stays in the party. */
  | { t: 'quit' }
  | { t: 'full' }
  | { t: 'bye'; why: string };

const HOST_LEFT = 'The host left the game.';
/** A guest that fell behind (a frozen tab) skips to the latest few snapshots. */
const MAX_WAITING_SNAPSHOTS = 30;
/** The host remembers this many snapshots that a guest has not confirmed: ten seconds' worth. */
const MAX_UNCONFIRMED = 300;
/** A guest's press can arrive this late at most, in seconds; later ones still count, as if this old. */
const MAX_PRESS_AGE = 0.3;

const GUEST_SEATS: Record<OnlineMode, readonly number[]> = { '1v1': [2], '2v2': [1, 2, 3] };
const other = (role: PlayerRole): PlayerRole => (role === 'setter' ? 'spiker' : 'setter');

interface Guest {
  link: Link;
  role: PlayerRole;
  player: number;
  input: RemoteInput;
  /** The newest snapshot it confirmed, which the next ones are compared with. Number 0 with null: none yet. */
  confirmed: { number: number; state: Encoded };
  /** What was sent after that one. */
  unconfirmed: Map<number, Encoded>;
  /** What happened, by snapshot, until it is confirmed. */
  events: [snapshot: number, events: Encoded[]][];
  lastInput: number;
  lastPress: number;
  /** The guest's clock in its newest input, and this machine's when it arrived. */
  inputAt: { sent: number; arrived: number } | null;
}

const noInput = (): RemoteInput => ({ x: 0, z: 0, block: false, presses: [], delay: 0 });

/** What belongs to one match, as it is at the start. */
const freshMatch = (): Pick<Guest, 'input' | 'confirmed' | 'unconfirmed' | 'events' | 'lastInput' | 'lastPress' | 'inputAt'> => ({
  input: noInput(),
  confirmed: { number: 0, state: null },
  unconfirmed: new Map(),
  events: [],
  lastInput: 0,
  lastPress: 0,
  inputAt: null,
});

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
  private matchNumber = 0;
  private snapshotNumber = 0;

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

  /** The latest input of the guest playing `player`. */
  inputOf(player: number): RemoteInput | null {
    return this.guests.find((each) => each.player === player)?.input ?? null;
  }

  /** The round trip to each guest, in seconds. */
  get roundTrips(): number[] {
    return this.guests.map((guest) => guest.link.roundTrip);
  }

  /** Starts a match, the first or the next one. False if someone is missing. */
  start(): boolean {
    if (!this.isFull) return false;
    this.isStarted = true;
    this.matchNumber += 1;
    this.snapshotNumber = 0;
    const roles = this.roles;
    for (const guest of this.guests) {
      Object.assign(guest, freshMatch());
      guest.link.send({ t: 'start', m: this.matchNumber, you: guest.player, roles } satisfies Message);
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

  /**
   * Sends each guest what changed since the last one it confirmed. Nothing is ever sent again: if one gets lost, the
   * next has all of it too. `state` must be new data every time.
   */
  sendSnapshot(state: Encoded, events: Encoded[]): void {
    if (!this.isStarted) return; // only this machine still shows the result
    const number = (this.snapshotNumber += 1);
    const now = performance.now();
    const patches = new Map<Encoded, Patch>(); // guests that confirmed the same one share it
    for (const guest of this.guests) {
      if (events.length > 0) guest.events.push([number, events]);
      if (guest.link.isCongested) continue; // skipped, so a slow connection catches up instead of falling behind
      const { confirmed, unconfirmed, inputAt } = guest;
      let patch = patches.get(confirmed.state);
      if (patch === undefined) patches.set(confirmed.state, (patch = diff(confirmed.state, state)));
      unconfirmed.set(number, state);
      if (unconfirmed.size > MAX_UNCONFIRMED) unconfirmed.delete(unconfirmed.keys().next().value as number);
      guest.link.sendFast({
        t: 'snap', m: this.matchNumber, n: number, at: now, b: confirmed.number, s: patch, e: guest.events,
        g: inputAt && inputAt.sent + now - inputAt.arrived, k: guest.lastPress,
      } satisfies Message);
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
    const guest: Guest = { link, role: 'spiker', player, ...freshMatch() };
    this.guests.push(guest);
    link.onMessage = (data) => {
      const message = data as Message;
      if (message.t === 'hello') {
        guest.role = message.role;
        this.sendLobby();
      } else if (message.t === 'in') {
        if (message.m === this.matchNumber) takeInput(guest, message);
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

/** Takes over a guest's input, unless a newer one is already there. */
function takeInput(guest: Guest, { n, g, v, a, x, z, b, p }: InputMessage): void {
  if (n <= guest.lastInput) return;
  const now = performance.now();
  const ageOf = (shownAt: number): number => Math.min(Math.max((now - shownAt) / 1000, 0), MAX_PRESS_AGE);
  guest.lastInput = n;
  guest.inputAt = { sent: g, arrived: now };
  const { input } = guest;
  Object.assign(input, { x, z, block: b });
  // It falls slowly, because an older press may still be waiting for its moment.
  input.delay = Math.max(ageOf(v), input.delay * 0.95);
  for (const [number, command, shownAt] of p) {
    if (number <= guest.lastPress) continue; // sent again before the guest knew that it had arrived
    guest.lastPress = number;
    const age = ageOf(shownAt);
    input.delay = Math.max(input.delay, age);
    input.presses.push({ command, age });
  }
  const state = guest.unconfirmed.get(a);
  if (state === undefined) return;
  guest.confirmed = { number: a, state };
  for (const number of guest.unconfirmed.keys()) if (number <= a) guest.unconfirmed.delete(number);
  guest.events = guest.events.filter(([number]) => number > a);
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
  readonly snapshots: ReceivedSnapshot[] = [];
  /** Which moment of the host's game to show. */
  playback = new Playback();
  /** This machine's clock up to which its input is in the newest snapshot, or null before any. */
  inputUntil: number | null = null;
  stats: unknown = null;
  /** The full states that a next patch may change, by number. */
  private readonly states = new Map<number, Encoded>();
  private latest = 0;
  private matchNumber = 0;
  private inputNumber = 0;
  private pressNumber = 0;
  /** Presses the host has not confirmed yet. */
  private presses: SentPress[] = [];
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
    const shownAt = this.playback.playhead;
    if (shownAt === null || !this.isStarted) return;
    for (const command of presses) this.presses.push([(this.pressNumber += 1), command, shownAt]);
    this.link?.sendFast({
      t: 'in', m: this.matchNumber, n: (this.inputNumber += 1), g: performance.now(), v: shownAt, a: this.latest,
      x, z, b: block, p: this.presses,
    } satisfies Message);
  }

  /** The newest state that arrived, maybe not shown yet. */
  get newest(): Encoded {
    return this.states.get(this.latest) ?? null;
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

  private receiveSnapshot({ n, at, b, s, e, g, k }: SnapshotMessage): void {
    if (n <= this.latest) return; // overtaken by a newer one
    const before = b === 0 ? null : this.states.get(b);
    if (before === undefined) return;
    const state = applyPatch(before, s);
    const events = e.filter(([number]) => number > this.latest).flatMap(([, each]) => each);
    this.states.set(n, state);
    for (const number of this.states.keys()) if (number < b) this.states.delete(number); // the host only moves on
    this.latest = n;
    this.inputUntil = g;
    this.presses = this.presses.filter(([number]) => number > k);
    this.playback.note(at, performance.now());
    this.snapshots.push({ state, events, sentAt: at });
    if (this.snapshots.length > MAX_WAITING_SNAPSHOTS) this.snapshots.shift();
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
      this.states.clear();
      this.latest = this.inputNumber = this.pressNumber = 0;
      this.presses = [];
      this.inputUntil = null;
      this.playback = new Playback();
      this.matchNumber = message.m;
      this.onStart(message.you, message.roles);
    } else if (message.t === 'end') {
      if (!this.isStarted) return; // this player ended it
      this.isStarted = false;
      this.onEnd(message.why);
    } else if (message.t === 'snap') {
      if (this.isStarted && message.m === this.matchNumber) this.receiveSnapshot(message);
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
