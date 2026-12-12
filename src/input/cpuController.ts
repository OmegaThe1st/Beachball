import * as THREE from 'three';
import { CPU, RECEIVE, SET, SET_POSITIONS, SET_TEMPOS, SPIKE, SetPosition, SetTempo } from '../gameplay/actionConfig';
import { predictLanding, secondsToFallTo } from '../gameplay/ballPrediction';
import { PlayerState, SetChoice, SpikeAction, dutyOf, sideSign } from '../gameplay/playerState';
import { perfectSetSpot } from '../gameplay/set';
import { SECONDS_TO_PEAK, availableSet, predictBallPassing, secondsSinceTakeoff, takeoffSpot } from '../gameplay/spike';
import { BallState, BallTouch, isFootprintOverCourt } from '../physics/ballState';
import { PLAYER_MAX_SPEED, SPIKE_LINE_DISTANCE } from '../world/constants';

/**
 * A simple CPU teammate. Like the keyboard, it only writes commands: where to go and what to press.
 * It decides anew every frame from what is happening on the court, so there is no plan to go stale.
 */
export class CpuController {
  /** What to set, or null to pick something new for every pass. */
  setPosition: SetPosition | null = null;
  setTempo: SetTempo | null = null;

  private planned: { pass: BallTouch; position: SetPosition; tempo: SetTempo } | null = null;
  // How far off the next presses will be, from -1 to 1. Drawn again after each press.
  private receiveError = randomError();
  private swingError = randomError();

  constructor(
    private readonly player: PlayerState,
    private readonly ball: BallState,
  ) {}

  update(): void {
    const { player, ball } = this;
    if (player.action.kind === 'spike') {
      this.goTo(player.position); // the jump moves the player, so this only stops the steering
      this.swing(player.action);
      return;
    }

    let spot: THREE.Vector3 | null = null;
    if (ball.landing === null) {
      if (ball.lastTouch?.half !== player.half) spot = this.receive();
      else if (dutyOf(player, ball) === 'setter') spot = this.set();
      else spot = this.attack();
    }
    this.goTo(spot ?? this.home());
  }

  /** Takes the other team's ball if it is this player's to take. */
  private receive(): THREE.Vector3 | null {
    const { player, ball } = this;
    const time = secondsToFallTo(ball, RECEIVE.platform.height);
    if (time === null || time < RECEIVE.timing.tooLate || !this.isComing()) return null;

    // Stand so that the ball comes down onto the platform, looking back along its flight.
    const along = new THREE.Vector3(ball.velocity.x, 0, ball.velocity.z).normalize();
    const spot = ball.position
      .clone()
      .addScaledVector(ball.velocity, time)
      .addScaledVector(along, RECEIVE.platform.forward)
      .setY(0);
    if (!this.isMine(spot, time)) return null;

    const lead = CPU.receiveLead.aim + CPU.receiveLead.error * this.receiveError;
    const isClose = player.position.distanceTo(spot) <= RECEIVE.maxReach;
    if (player.action.kind === 'free' && isClose && time <= lead) {
      player.commands.press('receive');
      this.receiveError = randomError();
    }
    return spot;
  }

  /** Flying toward this player's baseline and about to land in. A ball going out is left alone. */
  private isComing(): boolean {
    const { player, ball } = this;
    const sign = sideSign(player.half);
    if (ball.velocity.z * sign < CPU.minIncomingSpeed) return false;
    const landing = predictLanding(ball);
    return landing !== null && landing.z * sign > 0 && isFootprintOverCourt(landing.x, landing.z, ball.radius);
  }

  /** The spiker's, unless the setter got there first. A setter only helps when the spiker cannot make it. */
  private isMine(spot: THREE.Vector3, time: number): boolean {
    const { player } = this;
    if (player.teammate === null) return true;
    const theirDistance = player.teammate.position.distanceTo(spot);
    if (player.role === 'setter') return !canArrive(theirDistance, time);
    return theirDistance >= CPU.claimRadius || theirDistance >= player.position.distanceTo(spot);
  }

  /** Gets under the pass and chooses the set. The set itself happens by being there. */
  private set(): THREE.Vector3 | null {
    const { player, ball } = this;
    const { setChoice, commands } = player;
    if (setChoice === null) return null;

    if (!setChoice.isFixed) {
      if (this.planned?.pass !== setChoice.pass) {
        this.planned = {
          pass: setChoice.pass,
          position: this.setPosition ?? pick(SET_POSITIONS),
          tempo: this.setTempo ?? pick(SET_TEMPOS),
        };
      }
      // One press per frame each, until the choice is the planned one.
      if (setChoice.position !== this.planned.position) commands.press('cyclePosition');
      if (setChoice.tempo !== this.planned.tempo) commands.press('cycleTempo');
    }
    return perfectSetSpot(player, ball) ?? player.position;
  }

  /** Waits on the spiking line in front of the chosen position, and starts the approach on time. */
  private attack(): THREE.Vector3 | null {
    const { player, ball } = this;
    const choice = availableSet(player, ball);
    if (choice === null) return null;

    const untilHit = this.secondsUntilHit(choice);
    const approachSeconds = SPIKE.groundSeconds[choice.tempo] + SECONDS_TO_PEAK;
    const isTime = untilHit !== null && untilHit <= approachSeconds && untilHit > SECONDS_TO_PEAK;
    if (isTime && player.action.kind === 'free') player.commands.press('spike');

    return takeoffSpot(player, choice).setZ(sideSign(player.half) * SPIKE_LINE_DISTANCE);
  }

  /** Seconds until the set comes down to hitting height, or null if nobody is about to set the ball. */
  private secondsUntilHit(choice: SetChoice): number | null {
    const { player, ball } = this;
    if (ball.lastTouch?.kind === 'set') return secondsToFallTo(ball, SET.target.height);

    const setting = player.teammate?.action;
    if (setting?.kind !== 'set') return null;
    const untilHands = setting.phase === 'contact' ? -setting.elapsed : secondsToFallTo(ball, SET.hands.height);
    return untilHands === null ? null : untilHands + SET.contactSeconds + SET.flightSeconds[choice.tempo];
  }

  /** The second press, in the air: hits when the ball is about to reach the hand. */
  private swing(action: SpikeAction): void {
    const { player, ball } = this;
    if (action.swing !== null || secondsSinceTakeoff(action) < 0 || ball.lastTouch?.kind !== 'set') return;
    const { perfectFrom, perfectTo } = SPIKE.timing[action.tempo];
    const lead = (perfectFrom + perfectTo) / 2 + CPU.swingError * this.swingError;
    if (predictBallPassing(player, action, ball).arrival > lead) return;
    player.commands.press('spike');
    this.swingError = randomError();
  }

  private home(): THREE.Vector3 {
    const { role, half } = this.player;
    const sign = sideSign(half);
    const { x, netDistance } = CPU.home[role];
    return new THREE.Vector3(sign * x, 0, sign * netDistance);
  }

  /** Steers toward a spot and slows down in time to stop there. */
  private goTo(spot: THREE.Vector3): void {
    const { commands, position } = this.player;
    const way = new THREE.Vector3(spot.x - position.x, 0, spot.z - position.z);
    const distance = way.length();
    if (distance < CPU.closeEnough) way.set(0, 0, 0);
    else way.setLength(Math.min((distance * CPU.arriveRate) / PLAYER_MAX_SPEED, 1));
    commands.moveX = way.x;
    commands.moveZ = way.z;
  }
}

function canArrive(distance: number, seconds: number): boolean {
  return distance - CPU.lungeReach <= PLAYER_MAX_SPEED * seconds;
}

function pick<T>(options: readonly T[]): T {
  return options[Math.floor(Math.random() * options.length)];
}

function randomError(): number {
  return Math.random() * 2 - 1;
}
