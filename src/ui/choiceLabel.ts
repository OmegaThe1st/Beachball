import * as THREE from 'three';
import { PlayerState } from '../gameplay/playerState';
import { availableSet } from '../gameplay/spike';
import { BallState } from '../physics/ballState';
import { placeOnScreen } from './screenPlace';
import { POSITION_COLOR, TEMPO_COLOR } from './setChoicePanel';

const BESIDE = { x: 0.6, y: 1.3 }; // meters from the feet: next to the body, so it never covers the ball overhead

/**
 * The chosen set in two words, right beside the human, so nobody has to look away from the court to read it.
 * Setters see their own choice; spikers see the one they have to hit.
 */
export class ChoiceLabel {
  private readonly element = document.createElement('div');
  private readonly position = createWord(POSITION_COLOR);
  private readonly tempo = createWord(TEMPO_COLOR);
  private readonly anchor = new THREE.Vector3();

  constructor(private readonly container: HTMLElement) {
    this.element.style.cssText =
      'position:fixed;pointer-events:none;display:none;gap:4px;transform:translateY(-50%);' +
      'font:800 18px/1 system-ui,sans-serif;text-transform:uppercase;';
    this.element.append(this.position, this.tempo);
    document.body.appendChild(this.element);
  }

  /** `isShown` false hides it, for tutorial lessons that are not about attacking. */
  update(player: PlayerState, ball: BallState, camera: THREE.Camera, isShown = true): void {
    // Once the approach has begun, the spiker goes for what was chosen then.
    const choice = !isShown
      ? null
      : player.action.kind === 'spike'
        ? player.action
        : (player.setChoice ?? availableSet(player, ball));
    this.element.style.display = choice ? 'grid' : 'none';
    if (!choice) return;
    this.position.textContent = choice.position;
    this.tempo.textContent = choice.tempo;
    this.anchor.copy(player.position);
    this.anchor.x += BESIDE.x;
    this.anchor.y += BESIDE.y;
    placeOnScreen(this.element, this.anchor, camera, this.container);
  }
}

function createWord(color: string): HTMLElement {
  const element = document.createElement('div');
  element.style.cssText =
    `justify-self:start;padding:5px 8px;border-radius:7px;background:rgba(16,24,40,0.78);color:${color};`;
  return element;
}
