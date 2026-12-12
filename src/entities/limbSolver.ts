import * as THREE from 'three';

// Reused on every call.
const reach = new THREE.Vector3();
const bend = new THREE.Vector3();

/**
 * Bends a two-part limb (thigh + shin, or upper arm + forearm) so its end reaches `target`.
 * Writes where the middle joint goes into `joint` and where the limb really ends into `end`,
 * which falls short of the target if it is too far away.
 *
 * The two bones and the line from `start` to the end form a triangle with known side lengths, so the
 * law of cosines gives the joint. `bendToward` picks which way the knee or elbow points.
 */
export function solveLimb(
  start: THREE.Vector3,
  target: THREE.Vector3,
  upperLength: number,
  lowerLength: number,
  bendToward: THREE.Vector3,
  joint: THREE.Vector3,
  end: THREE.Vector3,
): void {
  reach.subVectors(target, start);
  const wantedDistance = reach.length();
  if (wantedDistance > 1e-6) reach.divideScalar(wantedDistance);
  else reach.set(0, -1, 0);

  const longest = (upperLength + lowerLength) * 0.999; // never quite straight, so the bend stays defined
  const shortest = Math.abs(upperLength - lowerLength) + 0.02;
  const distance = THREE.MathUtils.clamp(wantedDistance, shortest, longest);

  // The part of `bendToward` at right angles to the limb.
  bend.copy(bendToward).addScaledVector(reach, -bendToward.dot(reach));
  if (bend.lengthSq() < 1e-8) bend.set(reach.y, -reach.x, 0); // limb points straight at `bendToward`
  bend.normalize();

  const along = (upperLength ** 2 + distance ** 2 - lowerLength ** 2) / (2 * distance);
  const outward = Math.sqrt(Math.max(upperLength ** 2 - along ** 2, 0));

  joint.copy(start).addScaledVector(reach, along).addScaledVector(bend, outward);
  end.copy(start).addScaledVector(reach, distance);
}
