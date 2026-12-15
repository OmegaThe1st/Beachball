const CSS = `
.timing-flash { position:fixed; inset:0; z-index:4; pointer-events:none; opacity:0; transition:opacity .08s linear;
  box-shadow:inset 0 0 140px 40px rgba(77,255,136,0.6); }
.timing-flash.on { opacity:1; }
`;

/** The screen's edges glow green while it is time to press, in the tutorial. Seen without looking away from the ball. */
export class TimingFlash {
  private readonly element = document.createElement('div');
  private isOn = false;

  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.element.className = 'timing-flash';
    document.body.appendChild(this.element);
  }

  update(isNow: boolean): void {
    if (isNow === this.isOn) return;
    this.isOn = isNow;
    this.element.classList.toggle('on', isNow);
  }
}
