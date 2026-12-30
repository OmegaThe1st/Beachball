import { BallState, BallTouch, CourtHalf } from '../physics/ballState';
import { CPU, MATCH, SERVE } from './actionConfig';
import { startCelebrations, updateCelebrations } from './celebration';
import { MatchStats } from './matchStats';
import { PlayerState, placePlayer, sideSign } from './playerState';
import { serveSpot, startServe } from './serve';
import { BallReturn } from './ballReturn';
import { startWalkBack } from './walkBack';

/** Where a player waits between balls, which depends on the role. x is to the right, facing the net. */
export function homeOf({ role, half }: PlayerState): { x: number; z: number } {
  const sign = sideSign(half);
  const { x, netDistance } = CPU.home[role];
  return { x: sign * x, z: sign * netDistance };
}

/** Who won a rally, and why in a word or two. */
export interface Point {
  winner: CourtHalf;
  reason: string;
}

type Team = readonly [PlayerState, PlayerState];

/**
 * One set. Every rally is a point. The same player keeps serving while their team wins; when the other
 * team wins a rally it takes over the serve, and its two players alternate each time it does.
 */
export class Match {
  readonly score: Record<CourtHalf, number> = { human: 0, ai: 0 };
  /** The last point while its result is being shown, or null during a rally. */
  lastPoint: Point | null = null;
  serving: CourtHalf = 'human';
  stats = new MatchStats();

  private readonly serverIndex: Record<CourtHalf, number> = { human: 0, ai: 0 };
  private sincePoint = 0;
  private ballReturn: BallReturn | null = null; // while everyone walks back
  private touches: BallTouch[] = []; // of this rally, in order

  constructor(
    private readonly teams: Record<CourtHalf, Team>,
    private readonly ball: BallState,
  ) {}

  /** A fresh set, with the first blue player serving. */
  restart(): void {
    this.score.human = 0;
    this.score.ai = 0;
    this.stats = new MatchStats();
    this.serving = 'human';
    this.serverIndex.human = 0;
    this.serverIndex.ai = 1; // moves on to the first player when red wins the serve
    this.startRally();
  }

  /** Between rallies: from the point until the next serve is tossed. */
  get isWaiting(): boolean {
    return this.lastPoint !== null || (this.ball.lastTouch?.kind === 'serve' && this.ball.phase === 'guided');
  }

  /** Showing the reactions to a point, before everyone walks back. */
  get isCelebrating(): boolean {
    return this.lastPoint !== null && this.ballReturn === null;
  }

  /** The team that wins the set if it wins the next rally, or null. */
  get setPoint(): CourtHalf | null {
    const { human, ai } = this.score;
    if (this.winner !== null) return null;
    if (isWon(human + 1, ai)) return 'human';
    return isWon(ai + 1, human) ? 'ai' : null;
  }

  /** The team that has won the set, or null while it goes on. */
  get winner(): CourtHalf | null {
    const { human, ai } = this.score;
    if (isWon(human, ai)) return 'human';
    return isWon(ai, human) ? 'ai' : null;
  }

  /** The set is won and its last point has been shown. */
  get isOver(): boolean {
    return this.winner !== null && this.sincePoint >= MATCH.finalPauseSeconds;
  }

  update(deltaSeconds: number): void {
    if (this.lastPoint === null) {
      const { lastTouch } = this.ball;
      if (lastTouch && lastTouch !== this.touches[this.touches.length - 1]) this.touches.push(lastTouch);
      this.lastPoint = judgeRally(this.ball);
      if (this.lastPoint) {
        this.stats.recordRally(this.touches, this.lastPoint.winner);
        this.award(this.lastPoint.winner);
        this.celebrate(this.lastPoint.winner);
      }
      return;
    }
    this.sincePoint += deltaSeconds;
    const isSkipped = this.takeSkip() && this.sincePoint >= MATCH.skipAfterSeconds;
    if (this.winner !== null || (this.sincePoint < MATCH.pauseSeconds && !isSkipped)) {
      updateCelebrations(this.teams.human, deltaSeconds);
      updateCelebrations(this.teams.ai, deltaSeconds);
      return;
    }
    if (isSkipped || this.sincePoint >= MATCH.pauseSeconds + MATCH.walkTimeoutSeconds) {
      this.startRally();
      return;
    }
    this.walkBack(deltaSeconds);
  }

  /**
   * Everyone goes to their place while one of them throws the ball to the server. The rally starts once the ball
   * and everyone else are there. The one who threw it gets home during the serve.
   */
  private walkBack(deltaSeconds: number): void {
    const { ball, players, server } = this;
    if (this.ballReturn === null) {
      for (const player of players) {
        const { x, z } = player === server ? serveSpot(player) : homeOf(player);
        startWalkBack(player, x, z, { isNeeded: player === server });
      }
      this.ballReturn = new BallReturn(ball, players, server, homeOf);
    }
    this.ballReturn.update(deltaSeconds);
    const { isDone, fetcher } = this.ballReturn;
    if (!isDone || !players.every((player) => player === fetcher || player.walkBack?.isDone)) return;
    for (const player of players) {
      player.walkBack = null;
      player.isHoldingBall = false;
      player.commands.clearQueue();
    }
    this.startServing();
  }

  /** Whether anyone asked for the next serve. Takes every waiting press, so that an early one cannot count later. */
  private takeSkip(): boolean {
    let isSkipped = false;
    for (const { commands } of this.players) while (commands.take('skip') !== null) isSkipped = true;
    return isSkipped;
  }

  private get players(): PlayerState[] {
    return [...this.teams.human, ...this.teams.ai];
  }

  private get server(): PlayerState {
    return this.teams[this.serving][this.serverIndex[this.serving]];
  }

  private award(winner: CourtHalf): void {
    this.score[winner] += 1;
    if (winner === this.serving) return;
    this.serving = winner;
    this.serverIndex[winner] = 1 - this.serverIndex[winner];
  }

  private celebrate(winner: CourtHalf): void {
    const loser = winner === 'human' ? 'ai' : 'human';
    startCelebrations(this.teams[winner], this.teams[loser], this.ball.lastTouch?.by ?? null, this.winner !== null);
  }

  /** Puts everyone in their place right away. */
  private startRally(): void {
    for (const player of this.players) {
      const { x, z } = homeOf(player);
      placePlayer(player, x, z);
    }
    this.startServing();
  }

  private startServing(): void {
    this.lastPoint = null;
    this.sincePoint = 0;
    this.ballReturn = null;
    this.touches = [];
    startServe(this.server, this.ball, SERVE.holdLimitSeconds);
  }
}

function isWon(points: number, theirs: number): boolean {
  return points >= MATCH.pointsToWin && points - theirs >= MATCH.winBy;
}

/** In: a point against the half it landed on. Out: a point against whoever touched it last, blockers included. */
export function judgeRally({ landing, lastTouch }: BallState): Point | null {
  if (landing === null || lastTouch === null) return null;
  const loser = landing.inBounds ? landing.half : lastTouch.half;
  const winner = loser === 'human' ? 'ai' : 'human';
  const wonByTouch = winner === lastTouch.half;

  let reason = 'Ball down';
  if (lastTouch.kind === 'serve') reason = wonByTouch ? 'Ace' : 'Missed serve';
  else if (!landing.inBounds) reason = 'Out';
  else if (lastTouch.kind === 'spike') reason = !wonByTouch ? 'Into the net' : lastTouch.isTip ? 'Tip' : 'Spike';
  else if (lastTouch.kind === 'block' && wonByTouch) reason = 'Block';
  return { winner, reason };
}
