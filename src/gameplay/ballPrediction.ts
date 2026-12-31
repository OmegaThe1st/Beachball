import * as THREE from 'three';
import { stepBall } from '../physics/ballPhysics';
import { BallState, createBallState, launchBall, pullOn } from '../physics/ballState';
import { MAX_SUBSTEP_SECONDS } from '../world/constants';

const SEARCH_STEP_SECONDS = 0.004;
const MAX_FLIGHT_SECONDS = 5;

export interface ClosestApproach {
  /** Seconds from now. Negative = the ball was closest a moment ago. */
  time: number;
  /** Ball minus the point, at that moment. */
  offset: THREE.Vector3;
}

/**
 * When the flying ball is closest to a point that moves at a steady velocity, searching between
 * `earliest` and `latest` seconds from now.
 */
export function findClosestApproach(
  ball: BallState,
  point: THREE.Vector3,
  pointVelocity: THREE.Vector3,
  earliest: number,
  latest: number,
): ClosestApproach {
  const pull = pullOn(ball);
  const offsetAt = (t: number, out: THREE.Vector3): THREE.Vector3 => {
    out.subVectors(ball.position, point).addScaledVector(ball.velocity, t).addScaledVector(pointVelocity, -t);
    out.y -= 0.5 * pull * t * t;
    return out;
  };

  const offset = new THREE.Vector3();
  let bestTime = 0;
  let bestDistance = Infinity;
  const steps = Math.ceil((latest - earliest) / SEARCH_STEP_SECONDS);
  for (let i = 0; i <= steps; i++) {
    const t = earliest + ((latest - earliest) * i) / steps;
    const distance = offsetAt(t, offset).lengthSq();
    if (distance < bestDistance) {
      bestDistance = distance;
      bestTime = t;
    }
  }
  return { time: bestTime, offset: offsetAt(bestTime, offset) };
}

/**
 * Seconds until the ball comes down through `height`. Negative = it already did, that long ago.
 * null = its flight never gets that high.
 */
export function secondsToFallTo(ball: BallState, height: number): number | null {
  const pull = pullOn(ball);
  const rise = ball.velocity.y;
  const underRoot = rise * rise + 2 * pull * (ball.position.y - height);
  return underRoot < 0 ? null : (rise + Math.sqrt(underRoot)) / pull;
}

const rehearsal = createBallState({ x: 0, y: 0, z: 0 });

/**
 * Where the ball will first touch the sand if nobody plays it, or null if it already has
 * or is in a setter's hands. It runs a copy of the ball through the real physics, so a ball that will hit the net is predicted correctly.
 */
export function predictLanding(ball: BallState): THREE.Vector3 | null {
  if (ball.landing !== null || ball.phase === 'guided') return null;

  rehearsal.position.copy(ball.position);
  rehearsal.radius = ball.radius;
  rehearsal.isTouchingNet = ball.isTouchingNet;
  rehearsal.landing = null;
  launchBall(rehearsal, ball.velocity);
  rehearsal.dip = ball.dip;
  for (let t = 0; t < MAX_FLIGHT_SECONDS; t += MAX_SUBSTEP_SECONDS) {
    stepBall(rehearsal, MAX_SUBSTEP_SECONDS);
    if (rehearsal.landing !== null) return rehearsal.position;
  }
  return null;
}
