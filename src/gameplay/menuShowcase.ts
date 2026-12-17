import { ShowcaseIdle } from '../entities/showcaseIdle';
import { BallState, resetBall } from '../physics/ballState';
import { placePlayer, PlayerState } from './playerState';

// Behind the own baseline, so the court, the net and the sea are all behind the player.
export const SHOWCASE = {
  spot: { x: 1.2, z: 10.2 },
  /** Faces the camera, turned a little toward the court: a three-quarter view. */
  yaw: Math.PI - 0.6,
};

/**
 * The start screen's character: the human's player, the same one as in the game, stands out of the court with the
 * ball. `idle` says how it stands and where the ball is; this keeps the player on the spot and puts the ball there.
 * The other players stay where the match left them.
 */
export class MenuShowcase {
  readonly idle = new ShowcaseIdle();

  constructor(
    private readonly player: PlayerState,
    private readonly ball: BallState,
  ) {}

  /** Puts the player on the spot with the ball, in the stance of its role. */
  enter(): void {
    const { player, ball, idle } = this;
    placePlayer(player, SHOWCASE.spot.x, SHOWCASE.spot.z);
    player.yaw = SHOWCASE.yaw;
    idle.reset(idle.role);
    idle.update(player.position, player.yaw, 0);
    resetBall(ball, idle.ball.clone().add(player.position));
    ball.phase = 'guided'; // physics leaves it alone: the hands carry it
  }

  /**
   * Every frame after the players moved: keeps the player still and the ball where the idle has it.
   * @param turn radians from the usual three-quarter facing, while the player is being turned with the mouse
   */
  update(deltaSeconds: number, turn: number): void {
    const { player, ball, idle } = this;
    player.yaw = SHOWCASE.yaw + turn;
    player.velocity.set(0, 0, 0);
    idle.update(player.position, player.yaw, deltaSeconds);
    ball.position.copy(idle.ball).add(player.position);
    ball.velocity.set(0, 0, 0);
    ball.angularVelocity.copy(idle.ballSpin);
  }
}
