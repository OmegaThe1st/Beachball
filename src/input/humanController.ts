import { ActionCommand } from '../gameplay/commands';
import { PlayerRole, PlayerState, dutyOf } from '../gameplay/playerState';
import { BallState } from '../physics/ballState';
import { KeyboardInput } from './keyboard';

/**
 * Which key gives which command. The same key can mean different things to a setter and a spiker, and
 * follows the player's duty: a setter who took the first ball attacks with the spiker's keys.
 */
const KEY_BINDINGS: Record<PlayerRole, Record<string, ActionCommand>> = {
  setter: { Space: 'receive', KeyJ: 'cyclePosition', KeyK: 'cycleTempo' },
  spiker: { Space: 'receive', KeyJ: 'spike' },
};

/** Turns the keyboard into commands for one player. A CPU controller would write to the same commands. */
export class HumanController {
  constructor(
    private readonly player: PlayerState,
    private readonly input: KeyboardInput,
    private readonly ball: BallState,
  ) {}

  update(): void {
    const { player, input } = this;
    const { commands } = player;

    // World-axis mapping: W = -Z, S = +Z, A = -X, D = +X. Opposite keys cancel out.
    const held = (code: string): number => (input.isPressed(code) ? 1 : 0);
    commands.moveX = held('KeyD') - held('KeyA');
    commands.moveZ = held('KeyS') - held('KeyW');

    if (input.hasLostFocus()) commands.clearQueue();

    for (const [code, command] of Object.entries(KEY_BINDINGS[dutyOf(player, this.ball)])) {
      if (input.justPressed(code)) commands.press(command);
    }
  }
}
