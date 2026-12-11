import * as THREE from 'three';
import { DIG, INPUT_KEYS, REACH } from '../actionConfig';
import { ContactCheck, applyContact, evaluateContact } from '../contact';
import { spinAlong, velocityWithApex } from '../launchSolver';
import { forwardOf, showFeedback, sideSign, startRecovery } from '../playerState';
import { ActionContext, isHeldOrTapped, showContactFeedback } from './actionContext';

/**
 * Dig (Space). Opens a short contact window. If the ball is in reach during it, the ball goes
 * up in a high, controlled arc toward a spot near your net so the rally stays alive.
 * Where the ball is relative to your hands when contact happens decides how clean it is.
 * Holding A or D at contact nudges the pass that way.
 */
export const digAction = {
  tryStart(ctx: ActionContext): boolean {
    if (!ctx.input.justPressed(INPUT_KEYS.dig) || ctx.player.isAirborne) return false;
    ctx.player.action = { kind: 'digContact', remaining: DIG.windowSeconds };
    return true;
  },

  update(ctx: ActionContext): void {
    const { player, ball, dt } = ctx;
    const state = player.action;
    if (state.kind !== 'digContact') return;

    const check = evaluateContact(player, ball, REACH.dig);
    if (check) {
      launchDig(ctx, check);
      startRecovery(player, DIG.recoverySeconds.contact);
      return;
    }

    state.remaining -= dt;
    if (state.remaining <= 0) {
      showFeedback(player, 'MISS', 'bad');
      startRecovery(player, DIG.recoverySeconds.whiff);
    }
  },
};

function launchDig(ctx: ActionContext, check: ContactCheck): void {
  const { player, ball } = ctx;
  const sign = sideSign(player.half);
  const facing = forwardOf(player.yaw);

  // A/D held at the moment of contact shifts the target sideways.
  const aim = (isHeldOrTapped(ctx, INPUT_KEYS.right) ? 1 : 0) - (isHeldOrTapped(ctx, INPUT_KEYS.left) ? 1 : 0);
  const aimX = player.mesh.position.x + aim * DIG.aimShift;
  const aimZ = sign * DIG.targetDepthFromNet;

  const dx = aimX - ball.position.x;
  const dz = aimZ - ball.position.z;
  const distance = Math.hypot(dx, dz);
  const dirX = distance > 1e-6 ? dx / distance : facing.x;
  const dirZ = distance > 1e-6 ? dz / distance : facing.z;

  // A scraped dig falls short of the target, and off-center contact bends it.
  const quality = check.quality;
  const range = THREE.MathUtils.clamp(
    distance * THREE.MathUtils.lerp(DIG.rangeAtZeroQuality, 1, quality),
    DIG.minRange,
    DIG.maxRange,
  );
  const deflection = DIG.deflectionPerMeter * (1 - quality);
  const targetX = ball.position.x + dirX * range + check.offsetX * deflection;
  let targetZ = ball.position.z + dirZ * range + check.offsetZ * deflection;

  // A dig keeps the rally alive on your own side: it never lands closer to the net than
  // minDepthFromNet, so a dig taken near the net cannot be sent over it.
  const nearestAllowedZ = sign * DIG.minDepthFromNet;
  if ((targetZ - nearestAllowedZ) * sign < 0) targetZ = nearestAllowedZ;

  // Better contact means a higher, more controlled pass.
  const apexHeight = THREE.MathUtils.lerp(DIG.apexHeight.zeroQuality, DIG.apexHeight.perfect, quality);
  const velocity = velocityWithApex(ball.position, targetX, targetZ, apexHeight, { x: dirX, z: dirZ });
  const spin = spinAlong(dirX, dirZ, -DIG.backspinRadPerSecond);
  applyContact(player, ball, 'dig', quality, check.distance, velocity, spin);
  showContactFeedback(ctx, quality);
}
