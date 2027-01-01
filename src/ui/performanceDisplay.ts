const SHOW_MS = 500; // the numbers change this often, so they can be read

const READOUTS = { fps: 'FPS', ping: 'Ping' } as const;
type Readout = keyof typeof READOUTS;
const KEYS: Record<Readout, string> = { fps: 'beachball-show-fps', ping: 'beachball-show-ping' };

/**
 * The frames drawn per second and the ping, in the top right corner. Each has a switch in the menu, kept in
 * `localStorage`. The ping is the round trip to the other players, so it is only there online: a guest sees the one
 * to the host, the host one for each guest.
 */
export class PerformanceDisplay {
  /** The switches, for the menu. */
  readonly controls = document.createElement('div');
  private readonly element = document.createElement('div');
  private readonly isOn: Record<Readout, boolean> = {
    fps: localStorage.getItem(KEYS.fps) === '1',
    ping: localStorage.getItem(KEYS.ping) === '1',
  };
  private frames = 0;
  private since = performance.now();

  /** @param roundTrips in seconds; empty when not online */
  constructor(private readonly roundTrips: () => number[]) {
    this.element.dataset.performance = '';
    this.element.style.cssText =
      'position:fixed;right:16px;top:16px;z-index:12;pointer-events:none;display:none;gap:12px;padding:7px 10px;border-radius:9px;' +
      'background:rgba(20,20,20,0.72);color:#f2f2f2;font:700 12px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;';
    document.body.appendChild(this.element);
    this.controls.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:10px;';
    this.controls.append(this.toggle('fps'), this.toggle('ping'));
  }

  /** Call once for every frame that is drawn. */
  countFrame(): void {
    this.frames += 1;
    const now = performance.now();
    if (now - this.since < SHOW_MS) return;
    this.show(Math.round((this.frames * 1000) / (now - this.since)));
    this.frames = 0;
    this.since = now;
  }

  private show(fps: number): void {
    const pings = this.isOn.ping ? this.roundTrips().map((seconds) => Math.round(seconds * 1000)) : [];
    const parts: HTMLElement[] = [];
    if (this.isOn.fps) parts.push(readout(`${fps} FPS`, fps < 30 ? 'bad' : fps < 50 ? 'fair' : 'good'));
    for (const ping of pings) parts.push(readout(`${ping} ms`, ping > 200 ? 'bad' : ping > 100 ? 'fair' : 'good'));
    this.element.style.display = parts.length > 0 ? 'flex' : 'none';
    this.element.replaceChildren(...parts);
  }

  private toggle(which: Readout): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'menu-graphics';
    const label = (): void => {
      button.textContent = `${READOUTS[which]}: ${this.isOn[which] ? 'On' : 'Off'}`;
    };
    button.addEventListener('click', () => {
      this.isOn[which] = !this.isOn[which];
      localStorage.setItem(KEYS[which], this.isOn[which] ? '1' : '0');
      label();
    });
    label();
    return button;
  }
}

const COLORS = { good: '#8fe388', fair: '#f5c542', bad: '#ff9b8a' };

function readout(text: string, rating: keyof typeof COLORS): HTMLElement {
  const element = document.createElement('span');
  element.textContent = text;
  element.style.color = COLORS[rating];
  return element;
}
