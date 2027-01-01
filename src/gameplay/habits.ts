import { HABITS, SPIKE } from './actionConfig';
import { PlayerState } from './playerState';
import { Aim, usefulAims } from './spike';

/** Where along the net the attack was, as the other team sees it: by the side of the court, not by the set's name. */
export type AttackSide = 'left' | 'middle' | 'right';

interface SideHabit {
  aims: Record<Aim, number>; // how often each aim was used, older attacks counting less
  tips: number;
  attacks: number;
}

export function attackSideOf(x: number): AttackSide {
  if (Math.abs(x) < SPIKE.angled.x / 2) return 'middle'; // the same line as usefulAims
  return x < 0 ? 'left' : 'right';
}

/**
 * What the other team has noticed about one person's attacks: where they hit from each side, and how often they tip.
 * Only remembered within a match. The CPU mixes it into its reads as much as its `adapt` skill allows.
 */
export class Habits {
  private bySide: Record<AttackSide, SideHabit> = { left: empty(), middle: empty(), right: empty() };

  /** `of` is the person whose attacks are watched. */
  constructor(readonly of: PlayerState) {}

  reset(): void {
    this.bySide = { left: empty(), middle: empty(), right: empty() };
  }

  record(x: number, aim: Aim, isTip: boolean): void {
    const habit = this.bySide[attackSideOf(x)];
    // From the side, the near sideline is the same shot as straight.
    const shot = usefulAims(x).includes(aim) ? aim : 0;
    for (const key of [-1, 0, 1] as const) habit.aims[key] *= HABITS.memory;
    habit.tips *= HABITS.memory;
    habit.attacks *= HABITS.memory;
    habit.aims[shot] += 1;
    if (isTip) habit.tips += 1;
    habit.attacks += 1;
  }

  /**
   * How likely each of `aims` is from `x`, adding up to 1. With nothing seen yet they are equal; `adapt` (0..1) says how far
   * it trusts what it has seen. A few attacks are needed before the habit outweighs the even start.
   */
  aimWeights(x: number, aims: readonly Aim[], adapt: number): number[] {
    const habit = this.bySide[attackSideOf(x)];
    const seen = aims.map((aim) => habit.aims[aim] + HABITS.prior);
    const total = seen.reduce((sum, value) => sum + value, 0);
    return seen.map((value) => (1 - adapt) / aims.length + (adapt * value) / total);
  }

  /** How much of the attacks were tips, 0..1, starting at 0 until some are seen. */
  tipShare(): number {
    let tips = 0;
    let attacks = HABITS.prior;
    for (const habit of Object.values(this.bySide)) {
      tips += habit.tips;
      attacks += habit.attacks;
    }
    return tips / attacks;
  }

  describe(): string {
    const lines = (Object.keys(this.bySide) as AttackSide[]).map((side) => {
      const { aims, tips, attacks } = this.bySide[side];
      return `${side.padEnd(6)} left ${aims[-1].toFixed(1)}  straight ${aims[0].toFixed(1)}  right ${aims[1].toFixed(1)}  tips ${tips.toFixed(1)}/${attacks.toFixed(1)}`;
    });
    return ['habits of your attacks (older count less)', ...lines, `tip share ${(this.tipShare() * 100).toFixed(0)}%`].join('\n');
  }
}

/**
 * What the other team has noticed about one person's block: from each side, which shot they take away, if they jump at
 * all. Only remembered within a match.
 */
export class BlockHabits {
  private bySide = noBlocks();

  /** `of` is the person whose block is watched. */
  constructor(public of: PlayerState) {}

  reset(): void {
    this.bySide = noBlocks();
  }

  /** At each attack from `x`: the shot that went toward their hands, or null when they did not jump. */
  record(x: number, covered: Aim | null): void {
    const habit = this.bySide[attackSideOf(x)];
    for (const key of [-1, 0, 1] as const) habit.covered[key] *= HABITS.memory;
    habit.attacks = habit.attacks * HABITS.memory + 1;
    if (covered !== null) habit.covered[covered] += 1;
  }

  /** How likely it is that this shot is taken away, 0..1. Starts at 0, until some blocks are seen. */
  chanceOf(x: number, aim: Aim): number {
    const { covered, attacks } = this.bySide[attackSideOf(x)];
    return covered[aim] / (attacks + HABITS.prior);
  }

  /** How likely it is that an attack from here is blocked at all, 0..1. */
  chanceAt(x: number): number {
    const { covered, attacks } = this.bySide[attackSideOf(x)];
    return (covered[-1] + covered[0] + covered[1]) / (attacks + HABITS.prior);
  }
}

function noBlocks(): Record<AttackSide, { covered: Record<Aim, number>; attacks: number }> {
  const none = () => ({ covered: { [-1]: 0, 0: 0, 1: 0 }, attacks: 0 });
  return { left: none(), middle: none(), right: none() };
}

/** Picks an index from `weights` (adding up to 1) with `random` in 0..1, so a remembered random number keeps its pick. */
export function weightedIndex(weights: readonly number[], random: number): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i];
    if (random < sum) return i;
  }
  return weights.length - 1;
}

function empty(): SideHabit {
  return { aims: { [-1]: 0, 0: 0, 1: 0 }, tips: 0, attacks: 0 };
}
