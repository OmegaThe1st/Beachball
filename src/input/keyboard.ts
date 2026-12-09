/**
 * Tracks the keyboard in two ways:
 *  - HELD: is the key down right now? (isPressed)
 *  - EDGES: was it pressed or released since the last endFrame()? (justPressed / justReleased)
 *
 * Edges are recorded the moment the browser fires the event and stay readable until the end of
 * the frame, so even a tap shorter than one frame is never missed.
 * We use `event.code` (the physical key, e.g. "KeyW") so it works on any keyboard layout.
 */
const PREVENT_DEFAULT_KEYS = new Set(['Space']); // stops Space from scrolling the page

export class KeyboardInput {
  private readonly pressedKeys = new Set<string>();
  private readonly justPressedKeys = new Set<string>();
  private readonly justReleasedKeys = new Set<string>();
  private focusLost = false;

  constructor() {
    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return; // leave browser shortcuts alone
      if (PREVENT_DEFAULT_KEYS.has(event.code)) event.preventDefault();
      if (event.repeat) return; // holding a key makes the OS repeat keydown; ignore those
      if (!this.pressedKeys.has(event.code)) this.justPressedKeys.add(event.code);
      this.pressedKeys.add(event.code);
    });

    window.addEventListener('keyup', (event) => {
      if (this.pressedKeys.has(event.code)) this.justReleasedKeys.add(event.code);
      this.pressedKeys.delete(event.code);
    });

    // If the window loses focus while a key is held, we never get the keyup. Clear everything
    // and remember it, so gameplay can cancel anything that was in progress.
    window.addEventListener('blur', () => {
      this.pressedKeys.clear();
      this.justPressedKeys.clear();
      this.justReleasedKeys.clear();
      this.focusLost = true;
    });
  }

  /** Is the key down right now? */
  isPressed(code: string): boolean {
    return this.pressedKeys.has(code);
  }

  /** Did the key go down since the last endFrame()? */
  justPressed(code: string): boolean {
    return this.justPressedKeys.has(code);
  }

  /** Did the key come up since the last endFrame()? */
  justReleased(code: string): boolean {
    return this.justReleasedKeys.has(code);
  }

  /** True if the window lost focus since the last endFrame(). */
  hasLostFocus(): boolean {
    return this.focusLost;
  }

  /** Call once at the END of every frame, after all systems have read the input. */
  endFrame(): void {
    this.justPressedKeys.clear();
    this.justReleasedKeys.clear();
    this.focusLost = false;
  }
}
