import { BallTouch, CourtHalf } from '../physics/ballState';

/** What is counted for each player over a match. */
export interface PlayerStats {
  kills: number;  // spikes that won the rally
  aces: number;   // serves that won the rally
  blocks: number; // blocks that won the rally
  digs: number;   // spikes kept in play
  errors: number; // rallies lost by the player's own touch
}

const WINNING_TOUCH: Partial<Record<BallTouch['kind'], keyof PlayerStats>> = { spike: 'kills', serve: 'aces', block: 'blocks' };

/**
 * Counts each rally once it is over, from the list of its touches. That way a touch is judged by what
 * came of it: a dig only counts if the ball was kept up, and a spike that nobody could control is a kill.
 */
export class MatchStats {
  /** The most touches in one rally, the serve included. */
  longestRally = 0;

  private readonly byPlayer = new Map<object, PlayerStats>();

  /** Adds up the counts of these players. */
  totalOf(...players: object[]): PlayerStats {
    const total = noStats();
    for (const player of players) {
      const stats = this.of(player);
      for (const key of Object.keys(total) as (keyof PlayerStats)[]) total[key] += stats[key];
    }
    return total;
  }

  /** The counts of each player, in this order, to send to another machine. */
  export(players: readonly object[]): { longestRally: number; players: PlayerStats[] } {
    return { longestRally: this.longestRally, players: players.map((player) => ({ ...this.of(player) })) };
  }

  /** Counts received from another machine, for these players in the same order. */
  static from(data: { longestRally: number; players: PlayerStats[] }, players: readonly object[]): MatchStats {
    const stats = new MatchStats();
    stats.longestRally = data.longestRally;
    players.forEach((player, index) => stats.byPlayer.set(player, { ...data.players[index] }));
    return stats;
  }

  recordRally(touches: readonly BallTouch[], winner: CourtHalf): void {
    this.longestRally = Math.max(this.longestRally, touches.length);
    touches.forEach((touch, index) => {
      const isKeptUp = index < touches.length - 1;
      if (isKeptUp && isDig(touches, index)) this.add(touch, 'digs');
    });

    // The winners' last touch won the rally if the losers never got the ball under control after it:
    // they did not touch it, or only with a block or a first touch that went wrong.
    const lastOfWinner = touches.map(({ half }) => half).lastIndexOf(winner);
    const replies = touches.slice(lastOfWinner + 1);
    const winning = touches[lastOfWinner];
    const credit = winning && WINNING_TOUCH[winning.kind];
    if (winning && credit && replies.every(({ kind, number }) => kind === 'block' || (kind === 'receive' && number === 1))) {
      this.add(winning, credit);
    } else if (replies.length > 0) {
      this.add(replies[replies.length - 1], 'errors');
    }
  }

  private add({ by }: BallTouch, key: keyof PlayerStats): void {
    if (by) this.of(by)[key] += 1;
  }

  private of(player: object): PlayerStats {
    let stats = this.byPlayer.get(player);
    if (!stats) this.byPlayer.set(player, (stats = noStats()));
    return stats;
  }
}

/** A first touch on the other team's spike, also when it came off the own block. */
function isDig(touches: readonly BallTouch[], index: number): boolean {
  const { kind, half } = touches[index];
  if (kind !== 'receive') return false;
  let before = index - 1;
  if (touches[before]?.kind === 'block' && touches[before].half === half) before -= 1;
  return touches[before]?.kind === 'spike' && touches[before].half !== half;
}

function noStats(): PlayerStats {
  return { kills: 0, aces: 0, blocks: 0, digs: 0, errors: 0 };
}
