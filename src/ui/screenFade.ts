/** The whole screen goes dark between tutorial lessons, and back to the menu. The coach and menus stay on top. */
export class ScreenFade {
  private readonly element = document.createElement('div');
  private opacity = 0;

  constructor(private readonly fadeSeconds: number) {
    this.element.style.cssText = 'position:fixed;inset:0;z-index:3;pointer-events:none;background:#0b1220;opacity:0;';
    document.body.appendChild(this.element);
  }

  /** `darkness` 0..1 from the tutorial, or null to fade back by itself (after the tutorial ended in the dark). */
  update(darkness: number | null, realDeltaSeconds: number): void {
    const next = darkness ?? Math.max(this.opacity - realDeltaSeconds / this.fadeSeconds, 0);
    if (next === this.opacity) return;
    this.opacity = next;
    this.element.style.opacity = next.toFixed(3);
  }
}
