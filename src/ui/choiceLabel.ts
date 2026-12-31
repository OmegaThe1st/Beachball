import * as THREE from 'three';
import { SERVE, SERVE_TYPES, ServeType } from '../gameplay/actionConfig';
import { PlayerState } from '../gameplay/playerState';
import { availableSet } from '../gameplay/spike';
import { BallState } from '../physics/ballState';
import { placeOnScreen } from './screenPlace';
import { POSITION_COLOR, TEMPO_COLOR } from './setChoicePanel';

const BESIDE = { x: 0.6, y: 1.3 }; // meters from the feet: next to the body, so it never covers the ball overhead

const SERVE_NAMES: Record<ServeType, string> = { standing: 'Float', jumpFloat: 'Jump float', topspin: 'Topspin' };

/**
 * The chosen set in two words, right beside the human, so nobody has to look away from the court to read it.
 * Setters see their own choice; spikers see the one they have to hit. With the ball in hand it is the chosen serve,
 * if there is more than one, and the countdown when the time to serve runs out.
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
    const words = isShown ? wordsOf(player, ball) : [];
    this.element.style.display = words.some((word) => word !== '') ? 'grid' : 'none';
    [this.position, this.tempo].forEach((element, index) => {
      element.textContent = words[index] ?? '';
      element.style.display = words[index] ? 'block' : 'none';
    });
    if (words.length === 0) return;
    this.anchor.copy(player.position);
    this.anchor.x += BESIDE.x;
    this.anchor.y += BESIDE.y;
    placeOnScreen(this.element, this.anchor, camera, this.container);
  }
}

/** The two words to show, top and bottom. */
function wordsOf(player: PlayerState, ball: BallState): string[] {
  const { action } = player;
  if (action.kind === 'serve') {
    if (action.phase !== 'hold') return [];
    const isLate = action.tossIn !== null && action.tossIn <= SERVE.showLimitSeconds;
    return [SERVE_TYPES.length > 1 ? SERVE_NAMES[action.type] : '', isLate ? `Toss in ${Math.ceil(action.tossIn ?? 0)}` : ''];
  }
  // Once the approach has begun, the spiker goes for what was chosen then.
  const choice = action.kind === 'spike' ? action : (player.setChoice ?? availableSet(player, ball));
  return choice ? [choice.position, choice.tempo] : [];
}

function createWord(color: string): HTMLElement {
  const element = document.createElement('div');
  element.style.cssText =
    `justify-self:start;padding:5px 8px;border-radius:7px;background:rgba(16,24,40,0.78);color:${color};`;
  return element;
}
