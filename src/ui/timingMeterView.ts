import { MeterDisplay, MeterZones } from '../gameplay/timing';

// The meter floats just above the player's head. Its size is defined in WORLD units (meters), then
// converted to screen pixels using the camera's current scale, so it always looks the same size
// relative to the player and the court, however far the camera is zoomed.
const METER_WORLD_WIDTH = 1.2;
const METER_WORLD_HEIGHT = 0.14;

const ZONE_COLORS = {
  weak: 'rgba(235, 140, 60, 0.85)',
  good: 'rgba(245, 215, 70, 0.95)',
  perfect: 'rgba(80, 220, 110, 1)',
} as const;

const FEEDBACK_COLORS = { good: '#8dff8d', bad: '#ff7b7b', info: '#ffffff' } as const;

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/** On-screen timing meter and feedback text (PERFECT, EARLY, MISS...) anchored above a player. */
export class TimingMeterView {
  private readonly root = document.createElement('div');
  private readonly feedbackEl = document.createElement('div');
  private readonly labelEl = document.createElement('div');
  private readonly trackEl = document.createElement('div');
  private readonly markerEl = document.createElement('div');
  private builtForZones: MeterZones | null = null;

  constructor() {
    this.root.style.cssText =
      'position:fixed;pointer-events:none;display:none;text-align:center;white-space:nowrap;' +
      'font-family:monospace;font-weight:bold;transform:translate(-50%,-100%);';
    this.feedbackEl.style.cssText = 'text-shadow:0 1px 3px #000, 0 0 6px #000;';
    this.labelEl.style.cssText = 'color:#fff;text-shadow:0 1px 3px #000;';
    this.trackEl.style.cssText =
      'position:relative;margin:0 auto;background:rgba(0,0,0,0.6);border:1px solid rgba(255,255,255,0.85);' +
      'border-radius:3px;overflow:hidden;';
    this.markerEl.style.cssText =
      'position:absolute;top:0;bottom:0;width:3px;margin-left:-1px;background:#fff;box-shadow:0 0 4px #000;';

    this.root.append(this.feedbackEl, this.labelEl, this.trackEl);
    document.body.appendChild(this.root);
  }

  /**
   * @param anchor screen position (pixels) of the point just above the player's head
   * @param pixelsPerUnit how many screen pixels one world meter currently covers
   */
  render(display: MeterDisplay | null, anchor: { x: number; y: number } | null, pixelsPerUnit: number): void {
    if (!display || !anchor) {
      this.root.style.display = 'none';
      return;
    }

    this.root.style.display = 'block';
    this.root.style.left = `${anchor.x}px`;
    this.root.style.top = `${anchor.y}px`;

    const barWidth = Math.round(METER_WORLD_WIDTH * pixelsPerUnit);
    const barHeight = Math.max(7, Math.round(METER_WORLD_HEIGHT * pixelsPerUnit));

    // Feedback text (PERFECT / MISS ...)
    if (display.feedback) {
      this.feedbackEl.style.display = 'block';
      this.feedbackEl.style.color = FEEDBACK_COLORS[display.feedback.kind];
      this.feedbackEl.style.fontSize = `${clamp(0.26 * pixelsPerUnit, 12, 22)}px`;
      this.feedbackEl.textContent = display.feedback.text;
    } else {
      this.feedbackEl.style.display = 'none';
    }

    // Label (SET / JUMP / SPIKE / SERVE)
    this.labelEl.style.display = display.label ? 'block' : 'none';
    this.labelEl.style.fontSize = `${clamp(0.17 * pixelsPerUnit, 9, 15)}px`;
    this.labelEl.textContent = display.label;

    // The bar itself
    if (display.value === null || !display.zones) {
      this.trackEl.style.display = 'none';
      return;
    }
    this.trackEl.style.display = 'block';
    this.trackEl.style.width = `${barWidth}px`;
    this.trackEl.style.height = `${barHeight}px`;
    if (this.builtForZones !== display.zones) this.buildZones(display.zones);
    this.markerEl.style.left = `${display.value * 100}%`;
  }

  /** Draws the nested weak / good / perfect bands (only when the meter type changes). */
  private buildZones(zones: MeterZones): void {
    this.builtForZones = zones;
    this.trackEl.replaceChildren();
    for (const name of ['weak', 'good', 'perfect'] as const) {
      const [start, end] = zones[name];
      const band = document.createElement('div');
      band.style.cssText =
        `position:absolute;top:0;bottom:0;left:${start * 100}%;width:${(end - start) * 100}%;` +
        `background:${ZONE_COLORS[name]};`;
      this.trackEl.appendChild(band);
    }
    this.trackEl.appendChild(this.markerEl);
  }
}
