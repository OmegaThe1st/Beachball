import * as THREE from 'three';
import { BallState, Point3 } from '../physics/ballState';
import { GRAVITY, NET_HEIGHT } from '../world/constants';
import { SERVE, WALK_BACK } from './actionConfig';
import { followCurve } from './curve';
import { flightSeconds, secondsToClear, velocityToArrive } from './launchSolver';
import { PlayerState, forwardOf, sideSign, wrapAngle, yawToward } from './playerState';
import { fromFeet, serveSpot } from './serve';
import { startWalkBack, walkSeconds } from './walkBack';

const { fetch: FETCH, hold: HOLD, throw: THROW } = WALK_BACK;

/**
 * run: on the way to the ball. wait: a spectator is throwing it over. pickUp: bending down to it, then up with it.
 * hold: turning to the server, and waiting for them to be ready. throw: the swing. flight: on its way. done: caught.
 */
type Phase = 'run' | 'wait' | 'pickUp' | 'hold' | 'throw' | 'flight' | 'done';

interface Flight {
  from: THREE.Vector3;
  velocity: Point3;
  seconds: number;
}

/**
 * Brings the dead ball back: the closest player on its side of the net, other than the server, fetches it and throws
 * it to the server. The ball is `guided` as soon as someone has it, so physics leaves it alone.
 */
export class BallReturn {
  readonly fetcher: PlayerState;
  private readonly spot: THREE.Vector3; // where the server will stand
  private readonly hands: THREE.Vector3; // where the server will hold the ball
  private phase: Phase = 'run';
  private elapsed = 0; // in this phase
  private flight: Flight | null = null;

  constructor(
    private readonly ball: BallState,
    players: readonly PlayerState[],
    private readonly server: PlayerState,
    private readonly homeOf: (player: PlayerState) => { x: number; z: number },
  ) {
    const { half, handedness } = server;
    this.spot = serveSpot(server);
    this.hands = toVector(fromFeet({ position: this.spot, half, handedness }, SERVE.hold));

    const distanceToBall = (player: PlayerState): number => player.position.distanceTo(ball.position);
    this.fetcher = players
      .filter((player) => player !== server && isOnSideOf(player, ball.position.z))
      .reduce((a, b) => (distanceToBall(b) < distanceToBall(a) ? b : a));
    this.sendToBall();
  }

  get isDone(): boolean {
    return this.phase === 'done';
  }

  update(deltaSeconds: number): void {
    const { ball, fetcher, server } = this;
    this.elapsed += deltaSeconds;
    switch (this.phase) {
      case 'run':
        if (!fetcher.walkBack?.isDone) return;
        if (isInStands(ball.position)) {
          this.launch(this.holdPoint(), FETCH.stands.apexHeight);
          this.enter('wait');
        } else {
          this.enter('pickUp');
          fetcher.isHoldingBall = true;
        }
        return;
      case 'wait':
        if (this.fly(fetcher)) this.enter('hold');
        return;
      case 'pickUp':
        this.pickUp(deltaSeconds);
        return;
      case 'hold':
        this.holdBall();
        return;
      case 'throw':
        this.swing(deltaSeconds);
        return;
      case 'flight':
        if (this.fly(server)) this.enter('done');
    }
  }

  private enter(phase: Phase): void {
    this.phase = phase;
    this.elapsed = 0;
  }

  /** To a place beside the ball, or in front of the spectators if it is among them. */
  private sendToBall(): void {
    const { fetcher, ball } = this;
    const sign = sideSign(fetcher.half);
    const to = ball.position.clone().setY(0);
    if (isInStands(ball.position)) {
      to.x = Math.sign(to.x) * FETCH.stands.waitAt;
    } else {
      const way = fetcher.position.clone().sub(to).setY(0);
      if (way.lengthSq() < 1e-4) way.set(0, 0, sign);
      to.add(way.setLength(FETCH.reach));
    }
    to.z = sign * Math.max(to.z * sign, FETCH.minNetDistance);
    startWalkBack(fetcher, to.x, to.z, { speed: FETCH.speed, face: ball.position, isNeeded: true });
  }

  /** The hands go down to the ball, then bring it up in front of the body. */
  private pickUp(deltaSeconds: number): void {
    const { ball } = this;
    if (this.elapsed < FETCH.reachDownSeconds) return;
    ball.phase = 'guided';
    ball.angularVelocity.set(0, 0, 0);
    const left = FETCH.reachDownSeconds + FETCH.pickUpSeconds - this.elapsed + deltaSeconds;
    this.carry(this.holdPoint(), { x: 0, y: 0, z: 0 }, left, deltaSeconds);
    if (left <= deltaSeconds) this.enter('hold');
  }

  /** Turns to the server and throws once the ball will not get there before them. */
  private holdBall(): void {
    const { ball, fetcher, server, spot } = this;
    const { walkBack, position, half } = fetcher;
    if (walkBack === null) return;
    const sign = sideSign(half);
    walkBack.face = spot;
    if (server.half !== half) walkBack.to.z = sign * Math.max(walkBack.to.z * sign, THROW.minNetDistance);
    moveBall(ball, this.holdPoint());

    const turnOff = wrapAngle(yawToward(spot.x - position.x, spot.z - position.z) - fetcher.yaw);
    const isPlaced = walkBack.isDone && position.distanceTo(walkBack.to) < 0.1;
    if (!isPlaced || Math.abs(turnOff) > THROW.maxTurnOff) return;
    const { seconds } = this.planThrow();
    if (walkSeconds(server.position.distanceTo(spot)) + THROW.arriveAfter > THROW.seconds + seconds) return;
    this.enter('throw');
  }

  /** Swings the ball down and up along a curve that ends with the speed of the throw, then lets go. */
  private swing(deltaSeconds: number): void {
    const { ball, fetcher } = this;
    const left = THROW.seconds - this.elapsed + deltaSeconds;
    const flight = this.planThrow();
    this.carry(flight.from, flight.velocity, left, deltaSeconds);
    if (left > deltaSeconds) return;

    this.flight = flight;
    ball.angularVelocity.set(flight.velocity.z, 0, -flight.velocity.x).setLength(THROW.spin);
    fetcher.isHoldingBall = false;
    const { x, z } = this.homeOf(fetcher);
    startWalkBack(fetcher, x, z);
    this.enter('flight');
  }

  private planThrow(): Flight {
    const { fetcher, hands, ball } = this;
    const { release, apexHeight, netClearance } = THROW;
    const from = inFrontOf(fetcher, release);
    const isOverNet = from.z * hands.z < 0;
    const clear = isOverNet ? secondsToClear(from, hands, NET_HEIGHT + ball.radius + netClearance) : 0;
    const seconds = Math.max(flightSeconds(from.y, apexHeight, hands.y), clear);
    return { from, velocity: velocityToArrive(from, hands, seconds), seconds };
  }

  /** A throw by a spectator, from where the ball lies. */
  private launch(to: THREE.Vector3, apexHeight: number): void {
    const from = this.ball.position.clone();
    const seconds = flightSeconds(from.y, apexHeight, to.y);
    this.flight = { from, velocity: velocityToArrive(from, to, seconds), seconds };
  }

  /** Moves the ball along its flight, and the catcher's hands up in time. True once it is caught. */
  private fly(catcher: PlayerState): boolean {
    const { ball, flight } = this;
    if (flight === null) return true;
    const { from, velocity, seconds } = flight;
    const t = Math.min(this.elapsed, seconds);
    ball.phase = 'guided';
    ball.position.set(from.x + velocity.x * t, from.y + velocity.y * t - 0.5 * GRAVITY * t * t, from.z + velocity.z * t);
    ball.velocity.set(velocity.x, velocity.y - GRAVITY * t, velocity.z);
    if (seconds - t <= THROW.catchSeconds) catcher.isHoldingBall = true;
    if (t < seconds) return false;
    ball.velocity.set(0, 0, 0);
    ball.angularVelocity.set(0, 0, 0);
    this.flight = null;
    return true;
  }

  private carry(to: Point3, velocity: Point3, left: number, deltaSeconds: number): void {
    const { ball } = this;
    const time = Math.min(left, deltaSeconds);
    for (const axis of ['x', 'y', 'z'] as const) {
      const next = followCurve(ball.position[axis], ball.velocity[axis], to[axis], velocity[axis], left, time);
      ball.position[axis] = next.position;
      ball.velocity[axis] = next.velocity;
    }
  }

  private holdPoint(): THREE.Vector3 {
    return inFrontOf(this.fetcher, HOLD);
  }
}

function moveBall(ball: BallState, to: THREE.Vector3): void {
  ball.position.copy(to);
  ball.velocity.set(0, 0, 0);
}

function inFrontOf({ position, yaw }: PlayerState, place: { forward: number; height: number }): THREE.Vector3 {
  const ahead = forwardOf(yaw);
  return new THREE.Vector3(position.x + ahead.x * place.forward, place.height, position.z + ahead.z * place.forward);
}

function isOnSideOf(player: PlayerState, z: number): boolean {
  return sideSign(player.half) === (z >= 0 ? 1 : -1);
}

function isInStands({ x, z }: Point3): boolean {
  const { stands } = FETCH;
  return Math.abs(x) > stands.x && z > stands.fromZ && z < stands.toZ;
}

function toVector({ x, y, z }: Point3): THREE.Vector3 {
  return new THREE.Vector3(x, y, z);
}
