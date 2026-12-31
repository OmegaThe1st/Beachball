import { ActionCommand } from '../gameplay/commands';
import { PlayerState, isThirdTouchNext } from '../gameplay/playerState';
import { HumanController } from '../input/humanController';
import { BallState } from '../physics/ballState';

const LABELS: Record<ActionCommand, string> = {
  serve: 'Toss, then hit',
  cycleServe: 'Serve type',
  receive: 'Receive',
  dive: 'Dive',
  spike: 'Approach, then hit',
  tip: 'Tip (in the air)',
  block: 'Hold to block',
  cyclePosition: 'Set position',
  cycleTempo: 'Set tempo',
  skip: 'Next serve',
};

/** Shows what the keys do right now. It asks the controller, so it always matches the real bindings. */
export class KeyHints {
  private readonly element = document.createElement('div');
  private shown = '';

  constructor(
    private readonly player: PlayerState,
    private readonly controller: HumanController,
  ) {
    this.element.style.cssText =
      'position:fixed;left:20px;bottom:20px;pointer-events:none;display:none;padding:10px 12px;border-radius:14px;' +
      'background:rgba(20,20,20,0.72);border:1px solid #2c2c2c;color:#f2f2f2;font:600 13px/1 system-ui,sans-serif;';
    document.body.appendChild(this.element);
  }

  setVisible(isVisible: boolean): void {
    this.element.style.display = isVisible ? 'grid' : 'none';
    this.element.style.gap = '7px';
  }

  update(ball: BallState): void {
    const move: [string, string] = this.player.action.kind === 'serve' ? ['A D', 'Aim'] : ['WASD', 'Move'];
    const actions = Object.entries(this.controller.bindings()).map(([code, command]): [string, string] => [
      code.replace('Key', ''),
      this.labelOf(command, ball),
    ]);
    const hints = [move, ...actions, ['Esc', 'Pause']];

    const text = hints.join();
    if (text === this.shown) return; // only touch the page when something changed
    this.shown = text;
    this.element.replaceChildren(
      ...hints.map(([key, label]) => {
        const row = document.createElement('div');
        const cap = document.createElement('span');
        cap.textContent = key;
        cap.style.cssText = 'display:inline-block;width:52px;color:#f5c542;font-weight:800;';
        row.append(cap, label);
        return row;
      }),
    );
  }

  private labelOf(command: ActionCommand, ball: BallState): string {
    if (command === 'receive' && isThirdTouchNext(this.player, ball)) return 'Free ball';
    const { action } = this.player;
    if (command === 'serve' && action.kind === 'serve' && action.type === 'topspin') return 'Toss, jump, hit';
    return LABELS[command];
  }
}
