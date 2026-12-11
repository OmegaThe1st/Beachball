import * as THREE from 'three';
import { INPUT_KEYS, SERVE } from '../actionConfig';
import { applyContact } from '../contact';
import { degToRad, spinAlong, velocityOverNet, velocityToLand } from '../launchSolver';
import { forwardOf, showFeedback, sideSign, startRecovery } from '../playerState';
import { NET_HEIGHT } from '../../world/constants';
import { resetBall } from '../../physics/ballState';
import { rateMeter, ratingLabel } from '../timing';
import { ActionContext } from './actionContext';

/**
 * Standing float serve (I).
 *  - Serve-ready: the ball is held in front of the player. A/D rotate in steps, W/S still walk.
 *  - Press I: the timing meter runs and the player locks in place.
 *  - Press I again: serve. Timing sets POWER only. Direction is exactly where you face.
 * The ideal timing lands the ball SERVE.targetDepthFromNet past the net, on an arc that clears the
 * net with margin, wherever the server stands. Early falls short (maybe into the net), late flies long.
 */

/** Starts a serve: puts the ball in the player's hands. Rally logic will call this later. */
export function beginServe(ctx: ActionContext): void {
  const { player, ball } = ctx;
  if (player.isAirborne) return;

  player.yaw = baseYaw(ctx);
  player.action = { kind: 'serveReady' };
  resetBall(ball, holdPoint(ctx));
  ball.isHeld = true;
}

export const serveAction = {
  update(ctx: ActionContext): void {
    switch (ctx.player.action.kind) {
      case 'serveReady':
        updateReady(ctx);
        break;
      case 'serveTiming':
        updateTiming(ctx);
        break;
      default:
        break;
    }
  },
};

function baseYaw(ctx: ActionContext): number {
  return ctx.player.half === 'human' ? 0 : Math.PI;
}

/** Where the held ball sits: in front of the player at hand height. */
function holdPoint(ctx: ActionContext): { x: number; y: number; z: number } {
  const { player } = ctx;
  const facing = forwardOf(player.yaw);
  return {
    x: player.mesh.position.x + facing.x * SERVE.holdForward,
    y: player.jumpHeight + SERVE.holdHeight,
    z: player.mesh.position.z + facing.z * SERVE.holdForward,
  };
}

function pinBall(ctx: ActionContext): void {
  const { ball } = ctx;
  const point = holdPoint(ctx);
  ball.isHeld = true;
  ball.position.set(point.x, point.y, point.z);
  ball.velocity.set(0, 0, 0);
  ball.angularVelocity.set(0, 0, 0);
}

function updateReady(ctx: ActionContext): void {
  const { player, input } = ctx;

  // D turns right (yaw decreases), A turns left (yaw increases), one step per tap.
  const step = degToRad(SERVE.rotationStepDeg);
  const maxTurn = degToRad(SERVE.maxRotationDeg);
  const base = baseYaw(ctx);
  let turn = player.yaw - base;
  if (input.justPressed(INPUT_KEYS.left)) turn += step;
  if (input.justPressed(INPUT_KEYS.right)) turn -= step;
  turn = THREE.MathUtils.clamp(turn, -maxTurn, maxTurn);
  player.yaw = base + turn;

  pinBall(ctx);

  if (input.justPressed(INPUT_KEYS.serve)) {
    player.action = { kind: 'serveTiming', elapsed: 0 };
  }
}

function updateTiming(ctx: ActionContext): void {
  const { player, input, dt } = ctx;
  const state = player.action;
  if (state.kind !== 'serveTiming') return;

  pinBall(ctx);
  state.elapsed += dt;
  const value = THREE.MathUtils.clamp(state.elapsed / SERVE.timingSeconds, 0, 1);

  // Pressing again serves. If the meter runs out first, the serve goes at full "too late" power.
  if (input.justPressed(INPUT_KEYS.serve) || state.elapsed >= SERVE.timingSeconds) {
    strike(ctx, value);
  }
}

/**
 * The serve that lands SERVE.targetDepthFromNet past the net along the facing line and clears
 * the net by SERVE.netClearance. If you face too sideways for that to make sense, it falls back
 * to a fixed-angle serve.
 */
function idealServeVelocity(ctx: ActionContext, facing: { x: number; z: number }): { x: number; y: number; z: number } {
  const { player, ball } = ctx;
  const sign = sideSign(player.half);

  // Distance along the facing line from the ball to the landing spot: it must reach Z = -sign * depth.
  const facesNet = facing.z * sign < -0.3;
  if (facesNet) {
    const landDistance = (-sign * SERVE.targetDepthFromNet - ball.position.z) / facing.z;
    const overNet = velocityOverNet(ball.position, facing.x, facing.z, landDistance, NET_HEIGHT, SERVE.netClearance);
    if (overNet) return overNet;
  }

  return velocityToLand(
    ball.position,
    ball.position.x + facing.x * SERVE.fallbackRange,
    ball.position.z + facing.z * SERVE.fallbackRange,
    degToRad(SERVE.fallbackAngleDeg),
    facing,
  );
}

/** Power multiplier: 1.0 anywhere in the perfect band, down to `min` at 0 and up to `max` at 1. */
function speedMultiplier(value: number): number {
  const [perfectStart, perfectEnd] = SERVE.zones.perfect;
  const { min, max } = SERVE.speedMultiplier;
  if (value < perfectStart) return THREE.MathUtils.lerp(min, 1, value / perfectStart);
  if (value > perfectEnd) return THREE.MathUtils.lerp(1, max, (value - perfectEnd) / (1 - perfectEnd));
  return 1;
}

function strike(ctx: ActionContext, value: number): void {
  const { player, ball } = ctx;
  const facing = forwardOf(player.yaw);

  // Velocity of the IDEAL serve, then scaled by the timing multiplier. Scaling the whole velocity
  // keeps the launch angle and changes only the power.
  const ideal = idealServeVelocity(ctx, facing);
  const multiplier = speedMultiplier(value);
  const velocity = { x: ideal.x * multiplier, y: ideal.y * multiplier, z: ideal.z * multiplier };
  const spin = spinAlong(facing.x, facing.z, SERVE.spinRadPerSecond);

  applyContact(player, ball, 'serve', 1, 0, velocity, spin);

  const result = rateMeter(value, SERVE.zones);
  showFeedback(player, ratingLabel(result), result.rating === 'perfect' ? 'good' : 'info');
  startRecovery(player, SERVE.recoverySeconds);
}
