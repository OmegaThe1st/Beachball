import { SET_POSITIONS, SET_TEMPOS } from '../gameplay/actionConfig';
import { PlayerState } from '../gameplay/playerState';

const LINGER_SECONDS = 0.5; // stays this long after the ball left the hands, showing what was chosen

/**
 * Shows the setter's current choice while a pass is in the air. It says what, never when.
 * A spiker sees their teammate's choice, without the keys, and so does whoever makes a basic set.
 */
export class SetChoicePanel {
  private readonly element = document.createElement('div');
  private readonly keys: HTMLElement[] = [];
  private readonly positions = this.addRow('J', SET_POSITIONS);
  private readonly tempos = this.addRow('K', SET_TEMPOS);
  private sinceChoice = LINGER_SECONDS;

  constructor() {
    this.element.style.cssText =
      'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);pointer-events:none;opacity:0;' +
      'transition:opacity 0.12s;display:grid;gap:6px;font:800 15px/1 system-ui,sans-serif;letter-spacing:0.06em;';
    document.body.appendChild(this.element);
  }

  update(player: PlayerState, deltaSeconds: number): void {
    const setChoice = player.setChoice ?? player.teammate?.setChoice;
    this.sinceChoice = setChoice ? 0 : this.sinceChoice + deltaSeconds;
    this.element.style.opacity = this.sinceChoice < LINGER_SECONDS ? '1' : '0';
    if (!setChoice) return;
    for (const key of this.keys) key.style.opacity = player.setChoice?.isFixed === false ? '1' : '0';
    highlight(this.positions, SET_POSITIONS.indexOf(setChoice.position));
    highlight(this.tempos, SET_TEMPOS.indexOf(setChoice.tempo));
  }

  /** One row: the key that steps through it, then the options in that order. */
  private addRow(key: string, options: readonly string[]): HTMLElement[] {
    const row = document.createElement('div');
    row.style.cssText = 'display:grid;grid-template-columns:32px repeat(3,96px);gap:6px;color:#fff;';
    const cells = [key, ...options].map((text) => {
      const cell = document.createElement('div');
      cell.textContent = text.toUpperCase();
      cell.style.cssText = 'padding:8px 0;text-align:center;border-radius:6px;background:rgba(0,0,0,0.65);';
      return cell;
    });
    row.append(...cells);
    this.element.append(row);
    this.keys.push(cells[0]);
    return cells.slice(1);
  }
}

function highlight(cells: HTMLElement[], chosen: number): void {
  cells.forEach((cell, index) => {
    cell.style.background = index === chosen ? '#ffe066' : 'rgba(0,0,0,0.45)';
    cell.style.color = index === chosen ? '#2b1d14' : 'rgba(255,255,255,0.75)';
  });
}
