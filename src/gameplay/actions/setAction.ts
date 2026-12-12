import * as THREE from 'three';
import { INPUT_KEYS, REACH, SET } from '../actionConfig';
import { ContactCheck, applyContact, evaluateContact } from '../contact';
import { degToRad, spinAlong, velocityToLand } from '../launchSolver';
import { forwardOf, showFeedback, startRecovery } from '../playerState';
import { directionToZone } from '../setZones';
import { rateMeter, ratingLabel } from '../timing';
import { ActionContext } from './actionContext';

/**
 * Set (K). Hold to charge, release to set.
 * Charge picks how FAR the ball travels, along the direction the player faces. The best set is
 * in the middle of the meter: too little falls short, too much overshoots.
 */
export const setAction = {
  tryStart(ctx: ActionContext): boolean {
    if (!ctx.input.justPressed(INPUT_KEYS.set) || ctx.player.isAirborne) return false;
    ctx.player.action = { kind: 'setCharge', elapsed: 0 };
    return true;
  },

  update(ctx: ActionContext): void {
    updateCharge(ctx);
    updateContact(ctx); // runs in the same frame if the key was just released
  },
};

function updateCharge(ctx: ActionContext): void {
  const { player, input, dt } = ctx;
  const state = player.action;
  if (state.kind !== 'setCharge') return;

  state.elapsed += dt;
  const released = input.justReleased(INPUT_KEYS.set) || !input.isPressed(INPUT_KEYS.set);
  if (released) {
    const power = THREE.MathUtils.clamp(state.elapsed / SET.chargeSeconds, 0, 1);
    player.action = { kind: 'setContact', remaining: SET.contactWindowSeconds, power };
  }
}

function updateContact(ctx: ActionContext): void {
  const { player, ball, dt } = ctx;
  const state = player.action;
  if (state.kind !== 'setContact') return;

  const check = evaluateContact(player, ball, REACH.set);
  if (check) {
    launchSet(ctx, state.power, check);
    startRecovery(player, SET.recoverySeconds.contact);
    return;
  }

  state.remaining -= dt;
  if (state.remaining <= 0) {
    showFeedback(player, 'MISS', 'bad');
    startRecovery(player, SET.recoverySeconds.whiff);
  }
}

/** Charge 0 -> minRange, the ideal power -> idealRange, full charge -> maxRange. */
function rangeForPower(power: number): number {
  if (power <= SET.idealPower) {
    return THREE.MathUtils.lerp(SET.minRange, SET.idealRange, power / SET.idealPower);
  }
  return THREE.MathUtils.lerp(
    SET.idealRange,
    SET.maxRange,
    (power - SET.idealPower) / (1 - SET.idealPower),
  );
}

function launchSet(ctx: ActionContext, power: number, check: ContactCheck): void {
  const { player, ball } = ctx;
  // With a zone selected the set goes toward that zone, measured from the player's position (not
  // whatever the player happens to be facing right now). With none selected it goes the way the player faces.
  const facing = player.setZone !== null ? directionToZone(player, player.setZone) : forwardOf(player.yaw);
  const range = rangeForPower(power);

  // Contact off-center from the ideal point bends the set the way the ball was offset.
  const deflection = SET.deflectionPerMeter * (1 - check.quality);
  const targetX = ball.position.x + facing.x * range + check.offsetX * deflection;
  const targetZ = ball.position.z + facing.z * range + check.offsetZ * deflection;

  const velocity = velocityToLand(ball.position, targetX, targetZ, degToRad(SET.angleDeg), facing);
  const spin = spinAlong(facing.x, facing.z, -SET.backspinRadPerSecond);
  applyContact(player, ball, 'set', check.quality, check.distance, velocity, spin);

  // The set always happens, so a bad charge is "too soft" or "too hard", not a miss.
  const result = rateMeter(power, SET.zones);
  const isGood = result.rating === 'perfect' || result.rating === 'good';
  const text = isGood ? ratingLabel(result) : result.side === 'early' ? 'TOO SOFT' : 'TOO HARD';
  showFeedback(player, text, isGood ? 'good' : 'bad');
}
