import { BallState } from '../physics/ballState';
import { tryStartBlock, updateBlock } from './block';
import { BLOCK, RECEIVE, SERVE, SET } from './actionConfig';
import { tryStartDive, updateDive } from './dive';
import { ContactEvent, PlayerState } from './playerState';
import { tryStartReceive, updateReceive } from './receive';
import { updateServe } from './serve';
import { tryStartSet, updateSet, updateSetChoice } from './set';
import { tryStartSpike, updateSpike } from './spike';

/**
 * Runs a player's actions for one frame: starts one if the player is free and has reason to, and
 * advances the one in progress. Returns the ball contact, if there was one, for effects to react to.
 */
export function updatePlayerActions(player: PlayerState, ball: BallState, deltaSeconds: number): ContactEvent | null {
  player.touchLockout = Math.max(0, player.touchLockout - deltaSeconds);

  if (player.action.kind === 'recover') {
    player.action.remaining -= deltaSeconds;
    if (player.action.remaining <= 0) player.action = { kind: 'free' };
  }
  updateSetChoice(player, ball);
  if (player.action.kind === 'free') {
    const hasStarted =
      tryStartBlock(player, ball) || tryStartSpike(player, ball) || tryStartDive(player, ball) || tryStartReceive(player);
    if (!hasStarted) tryStartSet(player, ball);
  } else if (player.action.kind === 'set' && player.action.phase === 'ready') {
    // Hands that only went up in case the pass comes within reach must not block a save.
    if (!tryStartDive(player, ball)) tryStartReceive(player);
  }

  const contact =
    updateServe(player, ball, deltaSeconds) ??
    updateBlock(player, ball, deltaSeconds) ??
    updateSpike(player, ball, deltaSeconds) ??
    updateDive(player, ball, deltaSeconds) ??
    updateReceive(player, ball, deltaSeconds) ??
    updateSet(player, ball, deltaSeconds);

  player.movementScale = movementScaleOf(player);
  return contact;
}

function movementScaleOf({ action }: PlayerState): number {
  if (action.kind === 'free') return 1;
  if (action.kind === 'set') return SET.movementScale[action.phase];
  if (action.kind === 'spike' || action.kind === 'dive') return 0; // it moves the player itself
  if (action.kind === 'serve') return action.phase === 'hold' ? SERVE.movementScale : 0;
  if (action.kind === 'block') return action.phase === 'load' ? BLOCK.movementScale : 0;
  return RECEIVE.movementScale;
}
