import { KeyboardInput } from '../../input/keyboard';
import { BallState } from '../../physics/ballState';
import { PlayerState, showFeedback } from '../playerState';

/** Everything an action needs for one frame. The action system fills this in. */
export interface ActionContext {
  player: PlayerState;
  ball: BallState;
  input: KeyboardInput;
  dt: number; // seconds this frame
}

/** Held now, or tapped during this frame (so a very quick tap still counts). */
export function isHeldOrTapped(ctx: ActionContext, code: string): boolean {
  return ctx.input.isPressed(code) || ctx.input.justPressed(code);
}

/** Feedback text for actions without a timing meter (dig): based on how close the ball was. */
export function showContactFeedback(ctx: ActionContext, quality: number): void {
  if (quality >= 0.9) showFeedback(ctx.player, 'PERFECT', 'good');
  else if (quality >= 0.6) showFeedback(ctx.player, 'GOOD', 'good');
  else showFeedback(ctx.player, 'SCRAPED', 'bad');
}
