import { Match } from '../gameplay/match';
import { CourtHalf } from '../physics/ballState';

export const TEAMS: Record<CourtHalf, { name: string; color: string }> = {
  human: { name: 'Blue', color: '#2f7fff' },
  ai: { name: 'Red', color: '#e5484d' },
};

/**
 * The score, a dot beside the serving team, after each rally who won it and why, and whether the next one can end the set.
 * It is only there between rallies, so nothing covers the court while the ball is in play.
 */
export class Scoreboard {
  private readonly element = document.createElement('div');
  private readonly score = document.createElement('div');
  private readonly result = document.createElement('div');
  private readonly setPoint = document.createElement('div');
  private shown = '';

  constructor() {
    this.element.style.cssText =
      'position:fixed;left:50%;top:16px;transform:translateX(-50%);pointer-events:none;display:none;transition:opacity 0.25s;' +
      'text-align:center;color:#fff;font:800 20px/1 system-ui,sans-serif;';
    this.score.style.cssText =
      'display:inline-flex;overflow:hidden;border-radius:10px;background:rgba(20,20,20,0.88);border:1px solid #2c2c2c;' +
      'box-shadow:0 4px 14px rgba(0,0,0,0.25);';
    this.result.style.cssText =
      'margin-top:12px;font-size:28px;text-shadow:0 2px 0 rgba(0,0,0,0.45),0 0 8px rgba(0,0,0,0.35);';
    this.setPoint.style.cssText =
      'width:fit-content;margin:12px auto 0;padding:8px 14px;border-radius:999px;font-size:16px;' +
      'box-shadow:0 4px 14px rgba(0,0,0,0.25);';
    this.element.append(this.score, this.result, this.setPoint);
    document.body.appendChild(this.element);
  }

  setVisible(isVisible: boolean): void {
    this.element.style.display = isVisible ? 'block' : 'none';
  }

  update({ score, serving, lastPoint, isWaiting, isCelebrating, setPoint }: Match): void {
    this.element.style.opacity = isWaiting ? '1' : '0';
    const result = lastPoint && isCelebrating ? `${lastPoint.reason}: point ${TEAMS[lastPoint.winner].name}` : '';
    const text = [score.human, score.ai, serving, result, setPoint].join();
    if (text === this.shown) return; // only touch the page when something changed
    this.shown = text;
    this.result.textContent = result;
    this.setPoint.style.display = setPoint ? 'block' : 'none';
    if (setPoint) {
      this.setPoint.textContent = `Set point ${TEAMS[setPoint].name}`;
      this.setPoint.style.background = TEAMS[setPoint].color;
    }
    this.score.replaceChildren(teamCell('human', score.human, serving), teamCell('ai', score.ai, serving));
  }
}

function teamCell(half: CourtHalf, points: number, serving: CourtHalf): HTMLElement {
  const { name, color } = TEAMS[half];
  const cell = document.createElement('div');
  cell.style.cssText = `display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:4px solid ${color};`;
  const dot = document.createElement('span');
  dot.style.cssText =
    `width:9px;height:9px;border-radius:50%;background:${half === serving ? '#ffe066' : 'transparent'};`;
  const label = document.createElement('span');
  label.textContent = name;
  label.style.fontSize = '14px';
  const number = document.createElement('span');
  number.textContent = String(points);
  number.style.cssText = 'min-width:26px;font-size:24px;text-align:right;';
  cell.append(dot, label, number);
  return cell;
}
