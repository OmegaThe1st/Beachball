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
 * Velocity that, launched at `angleRad` above horizontal from `from`, reaches height `targetY`
 * (default: ground level, the ball resting on the sand) over the point (targetX, targetZ),
 * on its way down. The speed is solved for you.
 */
export function velocityToLand(
  from: Point3,
  targetX: number,
  targetZ: number,
  angleRad: number,
  fallbackDirection: { x: number; z: number } = { x: 0, z: -1 },
  targetY: number = BALL_RADIUS,
): Point3 {
  const direction = groundDirection(targetX - from.x, targetZ - from.z, fallbackDirection);
  const range = Math.max(direction.distance, MIN_RANGE);
  const heightAboveLanding = from.y - targetY;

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
 * Velocity for a pass that peaks at `apexHeight` (meters above the sand) and comes down to height
 * `targetY` over the point (targetX, targetZ). The hang time is set by the apex height, so a short
 * pass and a long pass both give the next player about the same time to get under the ball. Only
 * the sideways speed changes with distance.
 */
export function velocityWithApex(
  from: Point3,
  targetX: number,
  targetZ: number,
  apexHeight: number,
  fallbackDirection: { x: number; z: number } = { x: 0, z: -1 },
  targetY: number = BALL_RADIUS,
): Point3 {
  const direction = groundDirection(targetX - from.x, targetZ - from.z, fallbackDirection);

  // Up to the apex: vy = sqrt(2 g rise). Then down from the apex to the target height.
  const apex = Math.max(apexHeight, from.y + 0.1, targetY + 0.1);
  const verticalSpeed = Math.sqrt(2 * GRAVITY * (apex - from.y));
  const timeUp = verticalSpeed / GRAVITY;
  const timeDown = Math.sqrt((2 * (apex - targetY)) / GRAVITY);
  const horizontalSpeed = direction.distance / (timeUp + timeDown);

  return { x: direction.x * horizontalSpeed, y: verticalSpeed, z: direction.z * horizontalSpeed };
}

/**
 * Velocity for a shot that CLEARS THE NET and lands at ground level `landDistance` meters away,
 * traveling along the ground direction (dirX, dirZ). The net is the plane Z = 0.
 *
 * The arc is a parabola  y = y0 + u*x - k*x^2  (x = horizontal distance, u = tan(angle)).
 * Two conditions pin it down: it passes `clearance` above the net top (plus the ball's radius)
 * when x = distance-to-net, and it comes down to the sand at x = landDistance.
 * Solving those two equations for u and k gives the angle and the speed.
 *
 * Returns null when no sensible arc exists (for example, aiming along the net, or away from it).
 */
export function velocityOverNet(
  from: Point3,
  dirX: number,
  dirZ: number,
  landDistance: number,
  netTop: number,
  clearance: number,
): Point3 | null {
  if (Math.abs(dirZ) < 1e-6) return null;
  const netDistance = -from.z / dirZ; // distance along the shot line to the plane Z = 0
  if (netDistance < 0.2 || netDistance > landDistance - 0.5) return null;

  const netY = netTop + BALL_RADIUS + clearance;
  const groundY = BALL_RADIUS;
  const k =
    (groundY - from.y - (landDistance * (netY - from.y)) / netDistance) /
    (landDistance * (netDistance - landDistance));
  if (k <= 1e-6) return null;

  const tanAngle = (netY - from.y + k * netDistance * netDistance) / netDistance;
  const angle = Math.atan(tanAngle);
  if (angle < degToRad(5) || angle > degToRad(70)) return null; // keep it a believable serve arc

  // k = g * (1 + tan^2) / (2 * speed^2)  ->  speed^2 = g * (1 + tan^2) / (2 * k)
  const speed = Math.sqrt((GRAVITY * (1 + tanAngle * tanAngle)) / (2 * k));
  return { x: dirX * speed * Math.cos(angle), y: speed * Math.sin(angle), z: dirZ * speed * Math.cos(angle) };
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
