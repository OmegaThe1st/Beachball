import { Point3 } from '../physics/ballState';
import { GRAVITY } from '../world/constants';

// Aiming math for every action. The ball flies without drag, so its path is
//   position(t) = from + velocity * t - 0.5 * GRAVITY * t^2 (vertical only)
// and choosing where it goes and how long it takes fixes the velocity completely.

/** The velocity that takes the ball from `from` to `to` in exactly `seconds`. */
export function velocityToArrive(from: Point3, to: Point3, seconds: number): Point3 {
  return {
    x: (to.x - from.x) / seconds,
    y: (to.y - from.y) / seconds + 0.5 * GRAVITY * seconds,
    z: (to.z - from.z) / seconds,
  };
}

/**
 * Flight time of an arc that peaks at `apexHeight` and comes down to `toHeight`. The peak decides how
 * much time the next player gets, however far the ball travels.
 */
export function flightSeconds(fromHeight: number, apexHeight: number, toHeight: number): number {
  const apex = Math.max(apexHeight, fromHeight + 0.05, toHeight + 0.05);
  return Math.sqrt((2 * (apex - fromHeight)) / GRAVITY) + Math.sqrt((2 * (apex - toHeight)) / GRAVITY);
}
