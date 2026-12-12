import * as THREE from 'three';
import { BallState } from '../physics/ballState';
import { GRAVITY } from '../world/constants';
import { SET, SPIKE, SetTempo } from './actionConfig';
import { followCurve } from './curve';
import { ApproachPoint, PlayerState, SetChoice, SpikeAction, sideSign } from './playerState';

const JUMP_SPEED = Math.sqrt(2 * GRAVITY * SPIKE.jump.height);
/** Seconds from takeoff to the top of the jump, which is when the ball should be hit. */
export const SECONDS_TO_PEAK = JUMP_SPEED / GRAVITY;
/** Seconds from takeoff to landing. */
export const AIR_SECONDS = 2 * SECONDS_TO_PEAK;

/**
 * Starts the approach if the spiker pressed for it and the teammate has chosen a set. From here on it
 * runs by itself: to the chosen position, in the chosen tempo's time. If the setter changes the
 * choice afterwards, the spiker still goes for the old one.
 */
export function tryStartSpike(player: PlayerState, ball: BallState): boolean {
  if (player.role !== 'spiker') return false;
  const choice = availableSet(player, ball);
  if (choice === null || player.commands.take('spike') === null) return false;

  const groundSeconds = SPIKE.groundSeconds[choice.tempo];
  // Too far to get there in time: take off on time anyway, short of the spot.
  const run = takeoffSpot(player, choice)
    .sub(player.position)
    .clampLength(0, SPIKE.maxApproachSpeed * groundSeconds);

  const takeoff = run.add(player.position);

  player.action = {
    kind: 'spike',
    position: choice.position,
    tempo: choice.tempo,
    elapsed: 0,
    groundSeconds,
    path: planApproach(player, takeoff, choice.tempo, groundSeconds),
    takeoff,
  };
  return true;
}

/** Moves the player through the approach, the jump and the landing. */
export function updateSpike(player: PlayerState, deltaSeconds: number): void {
  const { action, position, velocity } = player;
  if (action.kind !== 'spike') return;

  // Hitting is the next step. Until then further presses do nothing, instead of starting another approach.
  while (player.commands.take('spike') !== null);

  action.elapsed += deltaSeconds;
  const jumpZ = -sideSign(player.half) * SPIKE.jump.forwardSpeed;
  const airTime = secondsSinceTakeoff(action);
  if (airTime < 0) {
    followPath(player, action);
    return;
  }

  const time = Math.min(airTime, AIR_SECONDS);
  position.copy(action.takeoff);
  position.z += jumpZ * time;
  position.y = Math.max(JUMP_SPEED * time - 0.5 * GRAVITY * time * time, 0);
  velocity.set(0, 0, jumpZ); // ground speed only: the time alone decides the height
  if (airTime >= AIR_SECONDS) {
    position.y = 0;
    velocity.multiplyScalar(SPIKE.landingSpeedKept);
    player.action = { kind: 'recover', remaining: SPIKE.recoverySeconds };
  }
}

function followPath({ position, velocity }: PlayerState, { path, elapsed }: SpikeAction): void {
  const next = path.findIndex((point) => point.at > elapsed);
  const from = path[next - 1];
  const to = path[next];
  for (const axis of ['x', 'z'] as const) {
    const now = followCurve(
      from.position[axis],
      from.velocity[axis],
      to.position[axis],
      to.velocity[axis],
      to.at - from.at,
      elapsed - from.at,
    );
    position[axis] = now.position;
    velocity[axis] = now.velocity;
  }
}

/** Lays out the slow, slow, fast rhythm: little ground at first, most of it in the long gathering stride. */
function planApproach(
  player: PlayerState,
  takeoff: THREE.Vector3,
  tempo: SetTempo,
  groundSeconds: number,
): SpikeAction['path'] {
  const start: ApproachPoint = { at: 0, position: player.position.clone(), velocity: player.velocity.clone() };
  const toNet = new THREE.Vector3(0, 0, -sideSign(player.half));
  const run = new THREE.Vector3().subVectors(takeoff, start.position);

  // The last bit bends toward the net, so a run from the side still jumps forward.
  const { min, max } = SPIKE.plantDistance;
  const plantDistance = THREE.MathUtils.clamp(run.length() * 0.3, min, max);
  const intoPlant = run.clone().clampLength(0, 0.9).add(toNet).normalize();
  const plantAt = groundSeconds - SPIKE.plantSeconds;
  const plantPosition = takeoff.clone().addScaledVector(intoPlant, -plantDistance);

  const way = new THREE.Vector3().subVectors(plantPosition, start.position);
  const { time, distance } = SPIKE.firstStep[tempo];
  const firstAt = plantAt * time;
  // Someone already running that way keeps some of their speed instead of braking for the slow step.
  const carried = way.lengthSq() > 1e-6 ? (start.velocity.dot(way) / way.lengthSq()) * firstAt * 0.55 : 0;
  const share = Math.max(distance, Math.min(carried, 0.5));
  const firstPosition = start.position.clone().addScaledVector(way, share);

  return [
    start,
    { at: firstAt, position: firstPosition, velocity: way.clone().multiplyScalar((1.2 * share) / firstAt) },
    { at: plantAt, position: plantPosition, velocity: way.clone().multiplyScalar((1 - share) / (plantAt - firstAt)) },
    { at: groundSeconds, position: takeoff, velocity: toNet.multiplyScalar(SPIKE.jump.forwardSpeed) },
  ];
}

/** Seconds since the feet left the sand. Negative = still approaching. */
export function secondsSinceTakeoff(action: SpikeAction): number {
  return action.elapsed - action.groundSeconds;
}

/** The teammate's choice for the pass in the air, or for the set that is already on its way. */
function availableSet({ teammate }: PlayerState, ball: BallState): SetChoice | null {
  if (teammate === null || ball.landing !== null) return null;
  if (teammate.setChoice !== null) return teammate.setChoice;
  const { lastSet } = teammate;
  return lastSet !== null && lastSet.touch === ball.lastTouch ? lastSet.choice : null;
}

/** Where to leave the sand so the hitting shoulder is behind the ball at the top of the jump. */
function takeoffSpot(player: PlayerState, choice: SetChoice): THREE.Vector3 {
  const sign = sideSign(player.half);
  const armSide = player.handedness === 'right' ? 1 : -1;
  return new THREE.Vector3(
    sign * (SET.target.x[choice.position] - armSide * SPIKE.contact.side),
    0,
    sign * (SET.target.netDistance + SPIKE.contact.forward + SPIKE.jump.forwardSpeed * SECONDS_TO_PEAK),
  );
}
