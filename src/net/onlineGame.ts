import * as THREE from 'three';
import { steerCelebration } from '../gameplay/celebration';
import { ActionCommand } from '../gameplay/commands';
import { Match } from '../gameplay/match';
import { MatchStats } from '../gameplay/matchStats';
import { isLandingDive } from '../gameplay/dive';
import { ContactEvent, PlayerState, wrapAngle } from '../gameplay/playerState';
import { steerWalkBack } from '../gameplay/walkBack';
import { BallState } from '../physics/ballState';
import { OnlineGuest, OnlineHost } from './online';
import { Encoded, SnapshotDecoder, SnapshotEncoder } from './snapshot';

const SNAPSHOTS_PER_SECOND = 30;
/** A guest's press can arrive this late at most; later ones still count, as if this old. */
const MAX_PRESS_AGE = 0.3;
/** Anything that moved further than this between two snapshots was placed there, so it does not slide. */
const TELEPORT_DISTANCE = 2.5;

interface Snapshot {
  p: Encoded[];
  b: Encoded;
  m: Encoded;
  /** Each player's sideways direction: in the air it is the aim, which turns the shoulders for everyone to see. */
  a: number[];
}

/**
 * The host's part of an online game, each frame: steers the guests' players with what they sent, and sends the
 * state of the game to everyone. `players` are in the host's order: 0 the host, 1 its teammate, 2 and 3 the others.
 */
export class HostGame {
  private readonly encoder: SnapshotEncoder;
  private readonly events: { player: number; contact: ContactEvent }[] = [];
  private sinceSnapshot = 0;
  private sentStats = false;

  constructor(
    private readonly session: OnlineHost,
    private readonly players: readonly PlayerState[],
    private readonly ball: BallState,
    private readonly match: Match,
  ) {
    this.encoder = new SnapshotEncoder([...players, ball]);
  }

  /** Whether a guest plays this player. */
  isRemote(player: PlayerState): boolean {
    return this.session.remotePlayers.includes(this.players.indexOf(player));
  }

  /** Writes the commands of a guest's player: before the actions, like any controller. */
  steer(player: PlayerState): void {
    const remote = this.session.inputOf(this.players.indexOf(player));
    if (!remote) {
      player.commands.moveX = player.commands.moveZ = 0;
      return;
    }
    const { input, roundTrip } = remote;
    const { commands } = player;
    commands.moveX = input.x;
    commands.moveZ = input.z;
    commands.isHoldingBlock = input.block;
    // The guest pressed while looking at a picture about one round trip old, and one snapshot behind on top.
    const age = Math.min(roundTrip + 1 / SNAPSHOTS_PER_SECOND, MAX_PRESS_AGE);
    commands.allowance = age;
    for (const press of input.presses.splice(0)) commands.press(press, age);
    // Between rallies the player joins the celebration and walks back, unless the guest steers.
    const isSteering = input.x !== 0 || input.z !== 0;
    if (player.celebration && !isSteering) steerCelebration(player);
    if (player.walkBack) steerWalkBack(player, isSteering);
  }

  /** A player hit the ball on this frame: the guests show it too. */
  recordContact(player: PlayerState, contact: ContactEvent): void {
    this.events.push({ player: this.players.indexOf(player), contact });
  }

  /** After the frame: sends the state now and then. Real seconds, so slow motion would not slow the sending. */
  update(realDeltaSeconds: number): void {
    this.sinceSnapshot += realDeltaSeconds;
    // On the frame closest to the moment, keeping what is left over: otherwise the rate drops with the frame rate.
    const period = 1 / SNAPSHOTS_PER_SECOND;
    if (this.sinceSnapshot + realDeltaSeconds / 2 >= period) {
      this.sinceSnapshot = Math.min(this.sinceSnapshot - period, period);
      const { encoder } = this;
      encoder.begin();
      const state: Snapshot = {
        p: this.players.map((player) => encoder.fields(player)),
        b: encoder.fields(this.ball),
        m: encoder.fields(this.match),
        a: this.players.map(({ commands }) => Math.round(commands.moveX * 10) / 10),
      };
      const events = this.events.splice(0).map(({ player, contact }) => [player, encoder.value(contact)]);
      this.session.sendSnapshot(state as unknown as Encoded, events);
    }
    if (this.match.isOver && !this.sentStats) {
      this.sentStats = true;
      this.session.sendStats(this.match.stats.export(this.players));
    }
    if (!this.match.isOver) this.sentStats = false;
  }
}

interface Slide {
  current: THREE.Vector3;
  from: THREE.Vector3;
  to: THREE.Vector3;
}

/** A number that counts the seconds of something a player does. */
interface Clock {
  target: Record<string, number>;
  key: string;
}

interface ClockSlide extends Clock {
  from: number;
  to: number;
}

/** The clocks a player's animation runs on right now. */
function clocksOf({ action, celebration }: PlayerState): Clock[] {
  const clocks: Clock[] = [];
  const add = (target: object, key: string): number => clocks.push({ target: target as Record<string, number>, key });
  if (action.kind === 'block') add(action, action.phase === 'load' ? 'held' : 'airTime');
  else if ('elapsed' in action) add(action, 'elapsed');
  if ('swing' in action && action.swing) add(action.swing, 'elapsed');
  if (celebration) add(celebration, 'elapsed');
  return clocks;
}

/**
 * A guest's part of an online game, each frame: applies the snapshots from the host to this machine's copy of the
 * game, moving players and ball smoothly between them, and sends the local player's commands.
 * `players` are in this machine's order: 0 is the player it controls, 1 its teammate, 2 and 3 the other team.
 */
export class GuestGame {
  /** This machine plays the far half: everything it receives is turned around. */
  readonly isTurned: boolean;
  private readonly decoder: SnapshotDecoder;
  /** This machine's player for each of the host's. */
  private readonly local: PlayerState[];
  /** Everything that moves: where it was drawn when the last snapshot came, and where that snapshot has it. */
  private readonly slides: Slide[];
  private readonly yawFrom = [0, 0, 0, 0];
  private readonly yawTo = [0, 0, 0, 0];
  private clocks: ClockSlide[] = [];
  private sinceSnapshot = 0;
  private interval = 1 / SNAPSHOTS_PER_SECOND;
  private hasSnapshot = false;
  private wasOver = false;
  private sentInput = '';

  constructor(
    private readonly session: OnlineGuest,
    players: readonly PlayerState[],
    private readonly you: number,
    private readonly ball: BallState,
    private readonly match: Match,
  ) {
    // Host players 0 and 1 are one team, 2 and 3 the other. This machine's player and its teammate come first here.
    const teammate = you ^ 1;
    const others = [0, 1, 2, 3].filter((player) => player !== you && player !== teammate);
    const order = [you, teammate, ...others]; // the host's player at each of this machine's places
    this.local = [0, 1, 2, 3].map((hostPlayer) => players[order.indexOf(hostPlayer)]);
    this.isTurned = you >= 2;
    this.decoder = new SnapshotDecoder([...this.local, ball], this.isTurned);
    const slide = (current: THREE.Vector3): Slide => ({ current, from: new THREE.Vector3(), to: new THREE.Vector3() });
    this.slides = [...this.local, ball].flatMap(({ position, velocity }) => [slide(position), slide(velocity)]);
  }

  /** At the start of the frame: applies what arrived and places everything between the last two snapshots. */
  update(
    realDeltaSeconds: number,
    onContact: (player: PlayerState, contact: ContactEvent) => void,
    onDiveLanding: (player: PlayerState) => void,
  ): void {
    const diveBefore = this.local.map(({ action }) => (action.kind === 'dive' ? { action, elapsed: action.elapsed } : null));
    const arrived = this.session.snapshots.splice(0);
    if (arrived.length > 0) this.receive(arrived, onContact);
    if (!this.hasSnapshot) return;

    this.sinceSnapshot += realDeltaSeconds; // after a new snapshot too, so that its first frame already moves
    const share = Math.min(this.sinceSnapshot / Math.max(this.interval, 1e-3), 1);
    for (const { current, from, to } of this.slides) current.lerpVectors(from, to, share);
    for (const { target, key, from, to } of this.clocks) target[key] = from + (to - from) * share;
    this.local.forEach((player, index) => {
      player.yaw = this.yawFrom[index] + wrapAngle(this.yawTo[index] - this.yawFrom[index]) * share;
      const { action } = player;
      const before = diveBefore[index];
      if (action.kind !== 'dive') return;
      if (isLandingDive(player, action.elapsed - (before?.action === action ? before.elapsed : 0))) onDiveLanding(player);
    });
  }

  /** Takes over the newest state, to be reached smoothly from what is drawn now. */
  private receive(
    arrived: { state: Encoded; events: Encoded }[],
    onContact: (player: PlayerState, contact: ContactEvent) => void,
  ): void {
    const { ball, decoder, local, match, slides } = this;
    for (const { current, from } of slides) from.copy(current);
    local.forEach((player, index) => (this.yawFrom[index] = player.yaw));
    const drawnClocks = new Map(local.flatMap(clocksOf).map(({ target, key }) => [target, { key, value: target[key] }]));
    const { lastTouch, phase, netContactCount } = ball;

    for (const { state, events } of arrived) {
      const snapshot = state as unknown as Snapshot;
      decoder.begin();
      local.forEach((player, index) => decoder.patch(player, snapshot.p[index] as { [key: string]: Encoded }));
      decoder.patch(ball, snapshot.b as { [key: string]: Encoded });
      decoder.patch(match, snapshot.m as { [key: string]: Encoded });
      for (const [player, contact] of events as [number, Encoded][]) {
        onContact(local[player], decoder.value(undefined, contact) as ContactEvent);
      }
      decoder.finish();
      local.forEach(({ commands }, index) => {
        if (index !== this.you) commands.moveX = (this.isTurned ? -1 : 1) * snapshot.a[index];
      });
    }

    for (const { current, to } of slides) to.copy(current);
    local.forEach((player, index) => (this.yawTo[index] = player.yaw));
    // Positions and velocities are in pairs. A placed body takes its new ones at once, and so does a ball that was
    // hit: a velocity halfway between two flights would send the ring on the sand somewhere else for a moment.
    const isHit = ball.lastTouch !== lastTouch || ball.phase !== phase || ball.netContactCount !== netContactCount;
    for (let index = 0; index < slides.length; index += 2) {
      const [position, velocity] = [slides[index], slides[index + 1]];
      const isPlaced = !this.hasSnapshot || position.from.distanceTo(position.to) > TELEPORT_DISTANCE;
      if (isPlaced) position.from.copy(position.to);
      if (isPlaced || (isHit && index === slides.length - 2)) velocity.from.copy(velocity.to);
      if (isPlaced && index / 2 < local.length) this.yawFrom[index / 2] = this.yawTo[index / 2];
    }
    // The animations run on these, so they have to move on every frame too. One that started again does not slide back.
    this.clocks = local.flatMap(clocksOf).flatMap(({ target, key }) => {
      const drawn = drawnClocks.get(target);
      const to = target[key];
      return drawn?.key === key && drawn.value < to ? [{ target, key, from: drawn.value, to }] : [];
    });

    if (this.hasSnapshot) this.interval += (Math.min(this.sinceSnapshot / arrived.length, 0.2) - this.interval) * 0.1;
    this.sinceSnapshot = 0;
    this.hasSnapshot = true;
    if (this.wasOver && !match.isOver) this.session.stats = null; // a rematch: the old counts are not its result
    this.wasOver = match.isOver;
  }

  /**
   * After the local controller wrote the commands: sends them to the host, if anything changed, and empties the
   * local queue. Without `isSteering` the movement is the automatic one after a point, which the host does itself.
   */
  sendInput(player: PlayerState, isSteering: boolean): void {
    const { commands } = player;
    const sign = this.isTurned ? -1 : 1; // back to the host's directions
    const presses: ActionCommand[] = commands.waiting.filter(({ age }) => age === 0).map(({ command }) => command);
    commands.clearQueue();
    const x = isSteering ? sign * commands.moveX : 0;
    const z = isSteering ? sign * commands.moveZ : 0;
    const input = `${x} ${z} ${commands.isHoldingBlock}`;
    if (input === this.sentInput && presses.length === 0) return;
    this.sentInput = input;
    this.session.sendInput(x, z, commands.isHoldingBlock, presses);
  }

  /** The match counts, once the host sent them at the end. */
  stats(): MatchStats | null {
    const data = this.session.stats as Parameters<typeof MatchStats.from>[0] | null;
    return data ? MatchStats.from(data, this.local) : null;
  }
}
