import * as THREE from 'three';
import { INPUT_KEYS, JUMP, REACH, SPIKE, SWING } from '../actionConfig';
import { ContactCheck, applyContact, evaluateContact } from '../contact';
import { degToRad, spinAlong, velocityForSpeed, velocityToLand } from '../launchSolver';
import { showFeedback, sideSign, startRecovery } from '../playerState';
import { PLAYER_JUMP_GRAVITY } from '../../world/constants';
import { Rating, rateMeter, ratingLabel } from '../timing';
import { ActionContext, isHeldOrTapped } from './actionContext';

/**
 * Spike (J), in four steps:
 *  1. Hold J: the jump meter fills. (You can still walk, slower.)
 *  2. Release J: you jump. Timing sets the jump height.
 *  3. In the air, press J: the swing meter starts. A/D now aim the spike (no steering).
 *  4. Press J again: you swing. Swing timing sets the power, and the ball must be in reach.
 */
export const spikeAction = {
  tryStart(ctx: ActionContext): boolean {
    if (!ctx.input.justPressed(INPUT_KEYS.spike) || ctx.player.isAirborne) return false;
    ctx.player.action = { kind: 'spikePrep', elapsed: 0 };
    return true;
  },

  update(ctx: ActionContext): void {
    // One step per frame, so the press that starts the swing meter cannot also fire the swing.
    switch (ctx.player.action.kind) {
      case 'spikePrep':
        updatePrep(ctx);
        break;
      case 'spikeAirborne':
        adjustAim(ctx);
        if (ctx.input.justPressed(INPUT_KEYS.spike)) ctx.player.action = { kind: 'spikeSwing', elapsed: 0 };
        break;
      case 'spikeSwing':
        updateSwing(ctx);
        break;
      case 'spikeContact':
        adjustAim(ctx);
        updateContact(ctx);
        break;
      default:
        break;
    }
  },
};

function updatePrep(ctx: ActionContext): void {
  const { player, input, dt } = ctx;
  const state = player.action;
  if (state.kind !== 'spikePrep') return;

  state.elapsed += dt;
  const released = input.justReleased(INPUT_KEYS.spike) || !input.isPressed(INPUT_KEYS.spike);
  if (!released) return;

  // Jump timing -> jump height. Early or late releases still hop, just lower.
  const value = THREE.MathUtils.clamp(state.elapsed / JUMP.chargeSeconds, 0, 1);
  const result = rateMeter(value, JUMP.zones);
  const height = THREE.MathUtils.lerp(JUMP.minHeight, JUMP.maxHeight, result.score);

  // Launch speed that reaches `height`: v = sqrt(2 * g * h), from the same projectile equations.
  player.jumpVelocity = Math.sqrt(2 * PLAYER_JUMP_GRAVITY * height);
  player.isAirborne = true;
  player.spikeAim = 0;
  player.action = { kind: 'spikeAirborne' };
  showFeedback(player, `JUMP: ${ratingLabel(result)}`, result.rating === 'perfect' || result.rating === 'good' ? 'good' : 'info');
}

/** A/D slide the spike target sideways while airborne. */
function adjustAim(ctx: ActionContext): void {
  const { player, dt } = ctx;
  const direction = (isHeldOrTapped(ctx, INPUT_KEYS.right) ? 1 : 0) - (isHeldOrTapped(ctx, INPUT_KEYS.left) ? 1 : 0);
  player.spikeAim = THREE.MathUtils.clamp(
    player.spikeAim + direction * SPIKE.aimSpeed * dt,
    -SPIKE.maxAim,
    SPIKE.maxAim,
  );
}

function updateSwing(ctx: ActionContext): void {
  const { player, input, dt } = ctx;
  const state = player.action;
  if (state.kind !== 'spikeSwing') return;

  adjustAim(ctx);
  state.elapsed += dt;
  const value = THREE.MathUtils.clamp(state.elapsed / SWING.seconds, 0, 1);

  if (input.justPressed(INPUT_KEYS.spike)) {
    const result = rateMeter(value, SWING.zones);
    player.action = { kind: 'spikeContact', remaining: SWING.contactWindowSeconds, rating: result.rating, score: result.score };
    if (result.rating === 'miss') showFeedback(player, `SWING: ${ratingLabel(result)}`, 'bad');
    return;
  }

  if (state.elapsed >= SWING.seconds) {
    showFeedback(player, 'TOO LATE', 'bad');
    startRecovery(player, SPIKE.recoverySeconds.whiff);
  }
}

function updateContact(ctx: ActionContext): void {
  const { player, ball, dt } = ctx;
  const state = player.action;
  if (state.kind !== 'spikeContact') return;

  // A swing timed far off connects with nothing, even if the ball is right there.
  if (state.rating === 'miss') {
    startRecovery(player, SPIKE.recoverySeconds.whiff);
    return;
  }

  const check = evaluateContact(player, ball, REACH.spike);
  if (check) {
    launchSpike(ctx, state.rating, check);
    startRecovery(player, SPIKE.recoverySeconds.contact);
    return;
  }

  state.remaining -= dt;
  if (state.remaining <= 0) {
    showFeedback(player, 'OUT OF REACH', 'bad');
    startRecovery(player, SPIKE.recoverySeconds.whiff);
  }
}

function launchSpike(ctx: ActionContext, rating: Rating, check: ContactCheck): void {
  const { player, ball } = ctx;
  const sign = sideSign(player.half);
  const quality = check.quality;
  const deflection = SPIKE.deflectionPerMeter * (1 - quality);

  if (rating === 'weak') {
    // A badly timed swing only tips the ball: soft, short, dropping just over the net.
    const targetX = SPIKE.targetX + player.spikeAim * SPIKE.tip.aimFactor + check.offsetX * deflection;
    const targetZ = -sign * SPIKE.tip.targetDepthFromNet + check.offsetZ * deflection;
    const velocity = velocityToLand(ball.position, targetX, targetZ, degToRad(SPIKE.tip.angleDeg), { x: 0, z: -sign });
    const dirLength = Math.hypot(velocity.x, velocity.z) || 1;
    const spin = spinAlong(velocity.x / dirLength, velocity.z / dirLength, SPIKE.tip.spinRadPerSecond);
    applyContact(player, ball, 'tip', quality, check.distance, velocity, spin);
    showFeedback(player, 'TIP', 'info');
    return;
  }

  // Good timing: a fast, low shot at the seam (shifted by A/D). Better timing means more speed,
  // and so does a better-positioned contact.
  const baseSpeed = rating === 'perfect' ? SPIKE.speed.perfect : SPIKE.speed.good;
  const speed = baseSpeed * THREE.MathUtils.lerp(SPIKE.speedAtZeroQuality, 1, quality);
  const targetX = SPIKE.targetX + player.spikeAim + check.offsetX * deflection;
  const targetZ = -sign * SPIKE.targetDepthFromNet + check.offsetZ * deflection;

  const velocity = velocityForSpeed(ball.position, targetX, targetZ, speed, { x: 0, z: -sign });
  const dirLength = Math.hypot(velocity.x, velocity.z) || 1;
  const spin = spinAlong(velocity.x / dirLength, velocity.z / dirLength, SPIKE.topspinRadPerSecond);
  applyContact(player, ball, 'spike', quality, check.distance, velocity, spin);
  showFeedback(player, rating === 'perfect' ? 'PERFECT SPIKE' : 'GOOD SPIKE', 'good');
}
