import { Point3 } from '../physics/ballState';
import { GRAVITY } from '../world/constants';

// Aiming math for every action. The ball flies without drag, so its path is
//   position(t) = from + velocity * t - 0.5 * GRAVITY * t^2 (vertical only)
// (with a stronger `pull` in place of GRAVITY for a dipping serve), and choosing where it goes and how long it takes fixes the velocity completely.

const MIN_WAY_TO_NET = 0.05; // meters. Closer than this, no arc would be steep enough

/** The velocity that takes the ball from `from` to `to` in exactly `seconds`. */
export function velocityToArrive(from: Point3, to: Point3, seconds: number, pull = GRAVITY): Point3 {
  return {
    x: (to.x - from.x) / seconds,
    y: (to.y - from.y) / seconds + 0.5 * pull * seconds,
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

/**
 * The shortest flight from `from` to `to` that still crosses the net plane at `height`. A slower ball
 * arcs higher in between. 0 = even a straight line clears it. With `before`, it is already that high this many
 * meters in front of the net, which a ball rising close to the net needs so as not to brush it.
 */
export function secondsToClear(from: Point3, to: Point3, height: number, before = 0, pull = GRAVITY): number {
  const way = Math.max(Math.abs(from.z) - before, MIN_WAY_TO_NET);
  const share = way / Math.abs(from.z - to.z); // of the way, where it has to be that high
  const missing = height - (from.y + (to.y - from.y) * share);
  return missing <= 0 ? 0 : Math.sqrt((2 * missing) / (pull * share * (1 - share)));
}
