import * as THREE from 'three';
import { PlayerState } from '../gameplay/playerState';
import { TimingCue } from '../gameplay/tutorial';
import { placeOnScreen } from './screenPlace';

const ABOVE_HEAD = 2.15; // meters from the feet
const WAIT_COLOR = '#ffe066';
const NOW_COLOR = '#4dff88';

/**
 * "Wait", then "Dive!", centered just above the player's head, in the style of the set choice beside the player,
 * so the eyes can stay on the court.
 */
export class TimingLabel {
  private readonly element = document.createElement('div');
  private readonly anchor = new THREE.Vector3();
  private shown: string | null = null; // the text, or null while hidden

  constructor(private readonly container: HTMLElement) {
    this.element.style.cssText =
      'position:fixed;pointer-events:none;display:none;padding:5px 10px;border-radius:7px;' +
      'background:rgba(16,24,40,0.78);font:800 18px/1 system-ui,sans-serif;text-transform:uppercase;';
    document.body.appendChild(this.element);
  }

  update(cue: TimingCue | null, player: PlayerState, camera: THREE.Camera): void {
    const isGo = cue?.isGo ?? null;
    const key = cue ? cue.text : null;
    if (key !== this.shown) {
      this.shown = key;
      this.element.style.display = isGo === null ? 'none' : 'block';
      this.element.textContent = cue?.text.replace(/[[\]]/g, '') ?? '';
      this.element.style.color = isGo ? NOW_COLOR : WAIT_COLOR;
    }
    if (isGo === null) return;
    this.anchor.copy(player.position);
    this.anchor.y += ABOVE_HEAD;
    placeOnScreen(this.element, this.anchor, camera, this.container);
    // Centered over the head, standing on the anchor.
    this.element.style.transform = 'translate(-50%, -100%)';
  }
}
