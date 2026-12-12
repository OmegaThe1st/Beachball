import { COURT_WIDTH, HALF_LENGTH } from '../world/constants';
import { CourtHalf } from '../physics/ballState';
import { PlayerState, sideSign } from './playerState';

/**
 * Standard volleyball zones, numbered by the team that OWNS the court, looking at the net:
 *
 *        net
 *   4    3    2     front row: left, middle, right
 *   5    6    1     back row:  left, middle, right
 *
 * We read them on the OPPONENT's court. For the human the opponent is on the -Z half, facing us,
 * so THEIR left is the world +X side (screen right) and their right is -X (screen left).
 * Each zone's target is the center of its cell: three equal columns, and the front and back rows
 * each take half of the opponent's half-court.
 */
const COLUMN_WIDTH = COURT_WIDTH / 3;
const FRONT_ROW_DEPTH = HALF_LENGTH / 4;     // center of the front row, measured from the net
const BACK_ROW_DEPTH = (HALF_LENGTH * 3) / 4; // center of the back row

/** column: +1 = the owning team's left, 0 = middle, -1 = right. depth: distance from the net. */
const ZONE_CELLS: Record<number, { column: -1 | 0 | 1; depth: number }> = {
  1: { column: -1, depth: BACK_ROW_DEPTH },
  2: { column: -1, depth: FRONT_ROW_DEPTH },
  3: { column: 0, depth: FRONT_ROW_DEPTH },
  4: { column: 1, depth: FRONT_ROW_DEPTH },
  5: { column: 1, depth: BACK_ROW_DEPTH },
  6: { column: 0, depth: BACK_ROW_DEPTH },
};

export const ZONE_NAMES: Record<number, string> = {
  1: 'right back',
  2: 'right front',
  3: 'middle front',
  4: 'left front',
  5: 'left back',
  6: 'middle back',
};

/**
 * Center of `zone` on the opponent's court, as seen from a player on `half`.
 * For the human this is on the -Z half; for the AI the layout is rotated 180 degrees.
 */
export function getZoneTarget(zone: number, half: CourtHalf): { x: number; z: number } {
  const cell = ZONE_CELLS[zone];
  const sign = sideSign(half);
  return { x: cell.column * COLUMN_WIDTH * sign, z: -sign * cell.depth };
}

/**
 * Unit direction on the ground from the player's CURRENT position toward the zone center
 * (so it stays correct as the player moves). Falls back to straight at the net if the player is
 * standing exactly on it.
 */
export function directionToZone(player: PlayerState, zone: number): { x: number; z: number } {
  const target = getZoneTarget(zone, player.half);
  const dx = target.x - player.mesh.position.x;
  const dz = target.z - player.mesh.position.z;
  const length = Math.hypot(dx, dz);
  return length > 1e-6 ? { x: dx / length, z: dz / length } : { x: 0, z: -sideSign(player.half) };
}
