import { wrapAngle } from '../gameplay/playerState';

const RADIANS_PER_PIXEL = 0.012;
const RETURN_RATE = 5; // per second: how quickly the player turns back after the mouse is let go

/**
 * Turns the start screen's character by dragging sideways on the empty part of the screen, and eases it back to its
 * usual angle when the mouse is let go. Only a press on `surface` itself counts, never one on a button or the panel.
 */
export class ShowcaseDrag {
  /** Radians added to the character's usual facing. */
  turn = 0;
  private pointer: number | null = null;
  private lastX = 0;

  constructor(
    surface: HTMLElement,
    private readonly isActive: () => boolean,
  ) {
    surface.addEventListener('pointerdown', (event) => {
      if (event.target !== surface || !this.isActive() || event.button !== 0) return;
      this.pointer = event.pointerId;
      this.lastX = event.clientX;
      surface.setPointerCapture(event.pointerId);
      surface.classList.add('is-dragging');
      event.preventDefault(); // no text selection while dragging
    });
    surface.addEventListener('pointermove', (event) => {
      if (event.pointerId !== this.pointer) return;
      // Dragging right turns the front of the player to the right of the screen.
      this.turn += (event.clientX - this.lastX) * RADIANS_PER_PIXEL;
      this.lastX = event.clientX;
    });
    const release = (event: PointerEvent): void => {
      if (event.pointerId !== this.pointer) return;
      this.pointer = null;
      surface.classList.remove('is-dragging');
      this.turn = wrapAngle(this.turn); // the short way back
    };
    surface.addEventListener('pointerup', release);
    surface.addEventListener('pointercancel', release);
  }

  /** Eases back while nothing holds the player. Real seconds: this is the menu, not the game. */
  update(realDeltaSeconds: number): void {
    if (this.pointer !== null && this.isActive()) return;
    this.pointer = null;
    this.turn *= Math.exp(-RETURN_RATE * realDeltaSeconds);
    if (Math.abs(this.turn) < 1e-4) this.turn = 0;
  }
}
