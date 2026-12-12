/**
 * The smoothest path between two moments (a cubic Hermite curve), for one axis. It starts at `from`
 * moving at `fromSpeed` and arrives at `to` moving at `toSpeed` after `seconds`. Returns where it is,
 * and how fast it moves, after `time`.
 */
export function followCurve(
  from: number,
  fromSpeed: number,
  to: number,
  toSpeed: number,
  seconds: number,
  time: number,
): { position: number; velocity: number } {
  const s = time / seconds;
  const s2 = s * s;
  const s3 = s2 * s;
  return {
    position:
      (2 * s3 - 3 * s2 + 1) * from +
      (s3 - 2 * s2 + s) * seconds * fromSpeed +
      (3 * s2 - 2 * s3) * to +
      (s3 - s2) * seconds * toSpeed,
    velocity:
      ((6 * s2 - 6 * s) * (from - to)) / seconds + (3 * s2 - 4 * s + 1) * fromSpeed + (3 * s2 - 2 * s) * toSpeed,
  };
}
