/**
 * Remembers which keys are currently held down.
 * We use `event.code` (the physical key, e.g. "KeyW") so it works on any keyboard layout.
 */
export class KeyboardInput {
  private readonly pressedKeys = new Set<string>();

  constructor() {
    window.addEventListener('keydown', (event) => this.pressedKeys.add(event.code));
    window.addEventListener('keyup', (event) => this.pressedKeys.delete(event.code));
    // If the window loses focus while a key is held, we never get the keyup. Clear everything.
    window.addEventListener('blur', () => this.pressedKeys.clear());
  }

  isPressed(code: string): boolean {
    return this.pressedKeys.has(code);
  }
}
