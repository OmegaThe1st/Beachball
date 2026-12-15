import { SET_POSITIONS, SET_TEMPOS } from '../gameplay/actionConfig';
import { PlayerState } from '../gameplay/playerState';

export const POSITION_COLOR = '#ffe066';
export const TEMPO_COLOR = '#7fe3ff';
const LINGER_SECONDS = 0.5; // stays this long after the ball left the hands, showing what was chosen
const OPTION_WIDTH = 84;    // pixels
const SLIDE = 'transform 0.1s ease-out';

/**
 * The setter's options and keys while a pass is in the air. It says what, never when.
 * Only for a human who can choose; ChoiceLabel shows the outcome beside the player, for both roles.
 * Position and tempo are two separate switches with their own color, so a glance is enough to tell them apart.
 */
export class SetChoicePanel {
  private readonly element = document.createElement('div');
  private readonly position = new Switch('J', SET_POSITIONS, POSITION_COLOR);
  private readonly tempo = new Switch('K', SET_TEMPOS, TEMPO_COLOR);
  private sinceChoice = LINGER_SECONDS;

  constructor() {
    this.element.style.cssText =
      'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);pointer-events:none;opacity:0;' +
      'transition:opacity 0.12s;display:flex;gap:20px;font:700 15px/1 system-ui,sans-serif;';
    this.element.append(this.position.element, this.tempo.element);
    document.body.appendChild(this.element);
  }

  /** `isShown` false hides it, for tutorial lessons that are not about setting. */
  update(player: PlayerState, deltaSeconds: number, isShown = true): void {
    const setChoice = isShown && player.setChoice?.isFixed === false ? player.setChoice : null;
    const isNew = this.sinceChoice > 0; // the panel just came up, so the highlight must not slide from the last choice
    this.sinceChoice = setChoice ? 0 : this.sinceChoice + deltaSeconds;
    this.element.style.opacity = this.sinceChoice < LINGER_SECONDS ? '1' : '0';
    if (!setChoice) return;
    this.position.show(SET_POSITIONS.indexOf(setChoice.position), !isNew);
    this.tempo.show(SET_TEMPOS.indexOf(setChoice.tempo), !isNew);
  }
}

/** A key cap, then the options it steps through in that order, with a highlight on the chosen one. */
class Switch {
  readonly element = document.createElement('div');
  private readonly highlight = document.createElement('div');
  private readonly options: HTMLElement[];

  constructor(key: string, options: readonly string[], color: string) {
    this.element.style.cssText =
      'display:flex;align-items:center;gap:8px;padding:6px;border-radius:14px;background:rgba(16,24,40,0.78);' +
      'box-shadow:0 4px 14px rgba(0,0,0,0.25);';
    const cap = document.createElement('div');
    cap.textContent = key;
    cap.style.cssText =
      `box-sizing:border-box;width:30px;height:30px;margin-left:4px;border-radius:7px;border:2px solid ${color};` +
      `border-bottom-width:4px;color:${color};font-size:14px;display:flex;align-items:center;justify-content:center;`;
    this.highlight.style.cssText =
      `position:absolute;top:0;left:0;width:${OPTION_WIDTH}px;height:100%;border-radius:9px;background:${color};`;

    this.options = options.map((text) => {
      const option = document.createElement('div');
      option.textContent = text[0].toUpperCase() + text.slice(1);
      option.style.cssText = `position:relative;width:${OPTION_WIDTH}px;padding:11px 0;text-align:center;`;
      return option;
    });
    const track = document.createElement('div');
    track.style.cssText = 'position:relative;display:flex;';
    track.append(this.highlight, ...this.options);
    this.element.append(cap, track);
  }

  show(chosen: number, canSlide: boolean): void {
    this.highlight.style.transition = canSlide ? SLIDE : 'none';
    this.highlight.style.transform = `translateX(${chosen * OPTION_WIDTH}px)`;
    this.options.forEach((option, index) => {
      option.style.color = index === chosen ? '#101828' : 'rgba(255,255,255,0.7)';
    });
  }
}
