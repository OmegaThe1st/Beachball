import { SERVE_TYPES } from '../gameplay/actionConfig';
import { isBlockTime } from '../gameplay/block';
import { steerCelebration } from '../gameplay/celebration';
import { steerWalkBack } from '../gameplay/walkBack';
import { ActionCommand } from '../gameplay/commands';
import { PlayerRole, PlayerState, dutyOf } from '../gameplay/playerState';
import { BallState } from '../physics/ballState';
import { KeyboardInput } from './keyboard';

/**
 * Which key gives which command. The same key can mean different things to a setter and a spiker, and
 * follows the player's duty: a setter who took the first ball attacks with the spiker's keys.
 */
const KEY_BINDINGS: Record<PlayerRole, Record<string, ActionCommand>> = {
  setter: { Space: 'receive', KeyL: 'dive', KeyJ: 'cyclePosition', KeyK: 'cycleTempo' },
  spiker: { Space: 'receive', KeyL: 'dive', KeyJ: 'spike', KeyK: 'tip' },
};

/** With the ball in hand, the role does not matter. The type is locked once the ball goes up. */
const SERVE_BINDINGS: Record<string, ActionCommand> = { KeyJ: 'serve' };
const CHOOSE_SERVE_BINDINGS: Record<string, ActionCommand> = { ...SERVE_BINDINGS, KeyK: 'cycleServe' };

/** After a point, while nobody can play the ball. */
const PAUSE_BINDINGS: Record<string, ActionCommand> = { Space: 'skip' };

/** While the other team has the ball, for either role. Held to load the jump, let go to take off. */
const BLOCK_KEY = 'KeyJ';
const DEFENSE_BINDINGS: Record<string, ActionCommand> = { Space: 'receive', KeyL: 'dive', [BLOCK_KEY]: 'block' };

/** Turns the keyboard into commands for one player. A CPU controller would write to the same commands. */
export class HumanController {
  /** A movement key is held: the direction is the person's own, not the automatic way back after a point. */
  isSteering = false;
  /** Off in the tutorial, whose lessons are about one serve at a time. */
  canChooseServe = true;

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
    // Between rallies the player joins the celebration and walks back, unless a key says to go somewhere else.
    const isSteering = (this.isSteering = commands.moveX !== 0 || commands.moveZ !== 0);
    if (player.celebration && !isSteering) steerCelebration(player);
    if (player.walkBack) steerWalkBack(player, isSteering);

    commands.isHoldingBlock = input.isPressed(BLOCK_KEY);

    if (input.hasLostFocus()) commands.clearQueue();

    for (const [code, command] of Object.entries(this.bindings())) {
      if (input.justPressed(code)) commands.press(command);
    }
  }

  /** What each key does right now. */
  bindings(): Record<string, ActionCommand> {
    const { player, ball } = this;
    if (player.celebration?.isFinal) return {};
    if (player.celebration || player.walkBack) return PAUSE_BINDINGS;
    if (player.action.kind === 'serve') {
      const canChoose = this.canChooseServe && player.action.phase === 'hold' && SERVE_TYPES.length > 1;
      return canChoose ? CHOOSE_SERVE_BINDINGS : SERVE_BINDINGS;
    }
    if (isBlockTime(player, ball)) return DEFENSE_BINDINGS;
    return KEY_BINDINGS[dutyOf(player, ball)];
  }
}
