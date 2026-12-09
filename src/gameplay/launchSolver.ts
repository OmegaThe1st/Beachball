import { BALL_RADIUS, GRAVITY } from '../world/constants';
import { Point3 } from '../physics/ballState';

// Projectile math used by every action. Same equation as the ball physics:
//   y = y0 + x * tan(angle) - g * x^2 / (2 * speed^2 * cos^2(angle))
// where x is the horizontal distance traveled. Actions pick a target and either an angle
// (set, dig, serve) or a speed (spike), and the solver returns the velocity that lands there.

const MIN_RANGE = 0.3;

/** Unit direction on the ground plane from (fromX, fromZ) to the target, or `fallback` if they coincide. */
function groundDirection(
  dx: number,
  dz: number,
  fallback: { x: number; z: number },
): { x: number; z: number; distance: number } {
  const distance = Math.hypot(dx, dz);
  if (distance < 1e-6) return { x: fallback.x, z: fallback.z, distance: 0 };
  return { x: dx / distance, z: dz / distance, distance };
}

/**
 * Velocity that, launched at `angleRad` above horizontal from `from`, lands at ground level
 * (ball resting on the sand) over the point (targetX, targetZ). The speed is solved for you.
 */
export function velocityToLand(
  from: Point3,
  targetX: number,
  targetZ: number,
  angleRad: number,
  fallbackDirection: { x: number; z: number } = { x: 0, z: -1 },
): Point3 {
  const direction = groundDirection(targetX - from.x, targetZ - from.z, fallbackDirection);
  const range = Math.max(direction.distance, MIN_RANGE);
  const heightAboveLanding = from.y - BALL_RADIUS;

  const cosAngle = Math.cos(angleRad);
  const tanAngle = Math.tan(angleRad);
  const denominator = 2 * cosAngle * cosAngle * (range * tanAngle + heightAboveLanding);

  // If the geometry is impossible (target far below a very flat angle), fall back to a flat-ground shot.
  const speedSquared =
    denominator > 1e-6
      ? (GRAVITY * range * range) / denominator
      : (GRAVITY * range) / Math.max(Math.sin(2 * angleRad), 0.1);
  const speed = Math.sqrt(speedSquared);

  return {
    x: direction.x * speed * cosAngle,
    y: speed * Math.sin(angleRad),
    z: direction.z * speed * cosAngle,
  };
}

/**
 * Velocity with the given `speed` that lands at ground level over (targetX, targetZ), using the
 * flatter of the two possible angles (the fast, low shot). If the speed is too low to reach the
 * target, it aims for the farthest point it can reach instead.
 */
export function velocityForSpeed(
  from: Point3,
  targetX: number,
  targetZ: number,
  speed: number,
  fallbackDirection: { x: number; z: number } = { x: 0, z: -1 },
): Point3 {
  const direction = groundDirection(targetX - from.x, targetZ - from.z, fallbackDirection);
  const range = Math.max(direction.distance, MIN_RANGE);
  const heightDrop = from.y - BALL_RADIUS; // how far the ball must fall by the time it lands

  // Landing after `range` meters means  y0 + range*u - a*(1 + u^2) = landingY, where u = tan(angle)
  // and a = g*range^2 / (2*speed^2). Rearranged:  a*u^2 - range*u + (a - heightDrop) = 0.
  const a = (GRAVITY * range * range) / (2 * speed * speed);
  const discriminant = range * range - 4 * a * (a - heightDrop);
  const tanAngle =
    discriminant >= 0 ? (range - Math.sqrt(discriminant)) / (2 * a) : range / (2 * a);

  const angle = Math.atan(tanAngle);
  return {
    x: direction.x * speed * Math.cos(angle),
    y: speed * Math.sin(angle),
    z: direction.z * speed * Math.cos(angle),
  };
}

/**
 * Spin vector for a ball traveling along the ground direction (dirX, dirZ).
 * Positive = topspin (the top of the ball rolls forward), negative = backspin.
 * Spin only rotates the ball visually for now.
 */
export function spinAlong(dirX: number, dirZ: number, radiansPerSecond: number): Point3 {
  return { x: dirZ * radiansPerSecond, y: 0, z: -dirX * radiansPerSecond };
}

export const degToRad = (degrees: number): number => (degrees * Math.PI) / 180;
