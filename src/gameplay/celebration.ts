import { PLAYER_MAX_SPEED } from '../world/constants';
import { CELEBRATION } from './actionConfig';
import { Celebration, PlayerState, yawToNet, yawToward } from './playerState';

type Team = readonly [PlayerState, PlayerState];

/**
 * Gives everyone a reaction to a point. `lastToTouch` is the player who won or lost it.
 * The winners run together for a high five if they are close enough; otherwise each cheers on the spot.
 */
export function startCelebrations(winners: Team, losers: Team, lastToTouch: object | null, isFinal: boolean): void {
  const { maxGap, chance } = CELEBRATION.highFive;
  const isTogether = isFinal || (distanceBetween(...winners) < maxGap && Math.random() < chance);
  for (const player of winners) {
    start(player, isTogether ? 'highFive' : player === lastToTouch ? 'armsUp' : 'fist', isFinal);
  }
  const blamed = losers.find((player) => player === lastToTouch) ?? losers[Math.random() < 0.5 ? 0 : 1];
  for (const player of losers) start(player, player === blamed ? 'headInHands' : 'handsOnKnees', isFinal);
}

function start(player: PlayerState, kind: Celebration['kind'], isFinal: boolean): void {
  const { from, to } = CELEBRATION.delay;
  player.celebration = { kind, elapsed: -(from + (to - from) * Math.random()), slap: null, isFinal };
}

/** Runs the clocks of a team's reactions. A high five begins once the two are together, and then turns into cheering. */
export function updateCelebrations(team: Team, deltaSeconds: number): void {
  const { slapGap, slapSeconds, giveUpSeconds } = CELEBRATION.highFive;
  for (const { celebration } of team) {
    if (celebration === null) continue;
    celebration.elapsed += deltaSeconds;
    if (celebration.kind !== 'highFive') continue;
    if (celebration.slap !== null) celebration.slap += deltaSeconds;
    const isDone = celebration.slap === null ? celebration.elapsed > giveUpSeconds : celebration.slap > slapSeconds;
    if (!isDone) continue;
    celebration.kind = celebration.isFinal ? 'armsUp' : 'fist';
    celebration.elapsed = 0;
  }

  const isReady = ({ celebration, action }: PlayerState): boolean =>
    celebration?.kind === 'highFive' && celebration.slap === null && celebration.elapsed > 0 && action.kind === 'free';
  if (!team.every(isReady) || distanceBetween(...team) > slapGap) return;
  for (const { celebration } of team) if (celebration) celebration.slap = 0;
}

/** Writes the movement of a reaction: toward the teammate for a high five, otherwise standing still. */
export function steerCelebration({ celebration, commands, position, teammate }: PlayerState): void {
  commands.moveX = 0;
  commands.moveZ = 0;
  if (celebration?.kind !== 'highFive' || celebration.slap !== null || celebration.elapsed < 0 || !teammate) return;
  const x = teammate.position.x - position.x;
  const z = teammate.position.z - position.z;
  const distance = Math.hypot(x, z);
  const { standApart, arriveRate } = CELEBRATION.highFive;
  const left = (distance - standApart) / 2; // each goes half of the way
  if (left <= 0) return;
  const speed = Math.min((left * arriveRate) / PLAYER_MAX_SPEED, 1);
  commands.moveX = (x / distance) * speed;
  commands.moveZ = (z / distance) * speed;
}

/** Where a celebrating player turns: to the teammate, out of the screen after the last point, or to the net when beaten. */
export function celebrationYaw({ half, position, teammate }: PlayerState, { kind, isFinal }: Celebration): number {
  if (kind === 'handsOnKnees' || kind === 'headInHands' || !teammate) return yawToNet(half);
  if (kind === 'armsUp' && isFinal) return yawToward(0, 1);
  return yawToward(teammate.position.x - position.x, teammate.position.z - position.z);
}

function distanceBetween(a: PlayerState, b: PlayerState): number {
  return Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
}
