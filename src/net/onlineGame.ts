import * as THREE from 'three';
import { steerCelebration } from '../gameplay/celebration';
import { ActionCommand } from '../gameplay/commands';
import { Match } from '../gameplay/match';
import { MatchStats } from '../gameplay/matchStats';
import { ContactEvent, PlayerState, wrapAngle } from '../gameplay/playerState';
import { steerWalkBack } from '../gameplay/walkBack';
import { BallState } from '../physics/ballState';
import { OnlineGuest, OnlineHost } from './online';
import { Encoded, SnapshotDecoder, SnapshotEncoder } from './snapshot';

const SNAPSHOTS_PER_SECOND = 30;
/** A guest's press can arrive this late at most; later ones still count, as if this old. */
const MAX_PRESS_AGE = 0.3;

interface Snapshot {
  p: Encoded[];
  b: Encoded;
  m: Encoded;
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
    if (this.sinceSnapshot >= 1 / SNAPSHOTS_PER_SECOND) {
      this.sinceSnapshot = 0;
      const { encoder } = this;
      encoder.begin();
      const state: Snapshot = {
        p: this.players.map((player) => encoder.fields(player)),
        b: encoder.fields(this.ball),
        m: encoder.fields(this.match),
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
  private readonly from: THREE.Vector3[] = [];
  private readonly to: THREE.Vector3[] = [];
  private readonly yawFrom: number[] = [];
  private readonly yawTo: number[] = [];
  private sinceSnapshot = 0;
  private interval = 1 / SNAPSHOTS_PER_SECOND;
  private hasSnapshot = false;

  constructor(
    private readonly session: OnlineGuest,
    players: readonly PlayerState[],
    you: number,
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
    for (let index = 0; index < 5; index += 1) {
      this.from.push(new THREE.Vector3());
      this.to.push(new THREE.Vector3());
      this.yawFrom.push(0);
      this.yawTo.push(0);
    }
  }

  /** At the start of the frame: applies what arrived and places everything between the last two snapshots. */
  update(realDeltaSeconds: number, onContact: (player: PlayerState, contact: ContactEvent) => void): void {
    const arrived = this.session.snapshots.splice(0);
    const bodies = [...this.local.map((player) => player.position), this.ball.position];
    for (const { state, events } of arrived) {
      // Smoothly from where things are drawn now to the new snapshot.
      bodies.forEach((position, index) => this.from[index].copy(position));
      this.local.forEach((player, index) => (this.yawFrom[index] = player.yaw));
      const snapshot = state as unknown as Snapshot;
      const { decoder } = this;
      decoder.begin();
      this.local.forEach((player, index) => decoder.patch(player, snapshot.p[index] as { [key: string]: Encoded }));
      decoder.patch(this.ball, snapshot.b as { [key: string]: Encoded });
      decoder.patch(this.match, snapshot.m as { [key: string]: Encoded });
      for (const [player, contact] of events as [number, Encoded][]) {
        onContact(this.local[player], decoder.value(undefined, contact) as ContactEvent);
      }
      decoder.finish();
      bodies.forEach((position, index) => this.to[index].copy(position));
      this.local.forEach((player, index) => (this.yawTo[index] = player.yaw));
      if (!this.hasSnapshot) bodies.forEach((_, index) => this.from[index].copy(this.to[index])); // nothing to come from
      this.hasSnapshot = true;
      this.interval += (Math.min(this.sinceSnapshot, 0.2) - this.interval) * 0.1;
      this.sinceSnapshot = 0;
    }
    if (!this.hasSnapshot) return;
    this.sinceSnapshot += realDeltaSeconds;
    const share = Math.min(this.sinceSnapshot / Math.max(this.interval, 1e-3), 1);
    bodies.forEach((position, index) => position.lerpVectors(this.from[index], this.to[index], share));
    this.local.forEach((player, index) => {
      player.yaw = this.yawFrom[index] + wrapAngle(this.yawTo[index] - this.yawFrom[index]) * share;
    });
  }

  /** After the local controller wrote the commands: sends them to the host and empties the local queue. */
  sendInput(player: PlayerState): void {
    const { commands } = player;
    const sign = this.isTurned ? -1 : 1; // back to the host's directions
    const presses: ActionCommand[] = commands.waiting.filter(({ age }) => age === 0).map(({ command }) => command);
    commands.clearQueue();
    this.session.sendInput(sign * commands.moveX, sign * commands.moveZ, commands.isHoldingBlock, presses);
  }

  /** The match counts, once the host sent them at the end. */
  stats(): MatchStats | null {
    const data = this.session.stats as Parameters<typeof MatchStats.from>[0] | null;
    return data ? MatchStats.from(data, this.local) : null;
  }
}
