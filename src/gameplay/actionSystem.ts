import * as THREE from 'three';
import { KeyboardInput } from '../input/keyboard';
import { BallState } from '../physics/ballState';
import { PLAYER_HEIGHT, PLAYER_JUMP_GRAVITY } from '../world/constants';
import { FACING, JUMP, SERVE, SET, SET_ZONE_CLEAR_KEY, SET_ZONE_KEYS, SPIKE, SWING } from './actionConfig';
import { ActionContext } from './actions/actionContext';
import { digAction } from './actions/digAction';
import { beginServe, serveAction } from './actions/serveAction';
import { setAction } from './actions/setAction';
import { spikeAction } from './actions/spikeAction';
import { PlayerState, startRecovery } from './playerState';
import { getZoneTarget } from './setZones';
import { MeterDisplay } from './timing';

const METER_LIFT = 0.25;       // meter floats this far above the head...
const METER_LIFT_SERVE = 0.95; // ...and higher during a serve, so it does not cover the held ball

/**
 * Runs the player's actions. Every frame it:
 *  1. ticks timers and the jump,
 *  2. if idle, lets a pressed action key start an action (one action at a time),
 *  3. runs the active action,
 *  4. turns the player toward the ball (while grounded),
 *  5. tells the movement system how WASD should behave right now,
 *  6. copies facing and jump height onto the mesh.
 */
export class ActionSystem {
  private readonly ctx: ActionContext;

  constructor(
    readonly player: PlayerState,
    ball: BallState,
    input: KeyboardInput,
  ) {
    this.ctx = { player, ball, input, dt: 0 };
  }

  /** Puts the ball in the player's hands for a serve. Debug code calls this for now; rally logic will later. */
  beginServe(): void {
    beginServe(this.ctx);
  }

  update(dt: number): void {
    const { player, input, ball } = this.ctx;
    this.ctx.dt = dt;

    if (input.hasLostFocus()) this.cancelActiveAction();

    player.contactLockout = Math.max(0, player.contactLockout - dt);
    if (player.feedback) {
      player.feedback.remaining -= dt;
      if (player.feedback.remaining <= 0) player.feedback = null;
    }

    this.updateZoneSelection();

    const landed = this.updateJump(dt);
    if (landed && player.action.kind.startsWith('spike')) {
      startRecovery(player, SPIKE.landingRecoverySeconds);
    }

    if (player.action.kind === 'idle') {
      // Priority if several keys are pressed in the same frame: set, then spike, then dig.
      for (const action of [setAction, spikeAction, digAction]) {
        if (action.tryStart(this.ctx)) break;
      }
    }

    this.runActiveAction();
    this.updateFacing(dt);
    this.updateMovementControl();
    this.syncMesh();

    // Safety: never leave the ball held when no serve is in progress.
    const serving = player.action.kind === 'serveReady' || player.action.kind === 'serveTiming';
    if (ball.isHeld && !serving) ball.isHeld = false;
  }

  /** What the on-screen meter should show right now (or null for nothing). */
  getMeterDisplay(): MeterDisplay | null {
    const { player } = this;
    const state = player.action;
    const feedback = player.feedback ? { text: player.feedback.text, kind: player.feedback.kind } : null;

    switch (state.kind) {
      case 'setCharge':
        return { label: 'SET', value: Math.min(state.elapsed / SET.chargeSeconds, 1), zones: SET.zones, feedback, lift: METER_LIFT };
      case 'spikePrep':
        return { label: 'JUMP', value: Math.min(state.elapsed / JUMP.chargeSeconds, 1), zones: JUMP.zones, feedback, lift: METER_LIFT };
      case 'spikeSwing':
        return { label: 'SPIKE', value: Math.min(state.elapsed / SWING.seconds, 1), zones: SWING.zones, feedback, lift: METER_LIFT };
      case 'serveTiming':
        return { label: 'SERVE', value: Math.min(state.elapsed / SERVE.timingSeconds, 1), zones: SERVE.zones, feedback, lift: METER_LIFT_SERVE };
      case 'serveReady':
        return { label: 'SERVE  A/D aim  I start', value: null, zones: null, feedback, lift: METER_LIFT_SERVE };
      default:
        return feedback ? { label: '', value: null, zones: null, feedback, lift: METER_LIFT } : null;
    }
  }

  private runActiveAction(): void {
    switch (this.player.action.kind) {
      case 'setCharge':
      case 'setContact':
        setAction.update(this.ctx);
        break;
      case 'spikePrep':
      case 'spikeSwing':
      case 'spikeContact':
        spikeAction.update(this.ctx);
        break;
      case 'digContact':
        digAction.update(this.ctx);
        break;
      case 'serveReady':
      case 'serveTiming':
        serveAction.update(this.ctx);
        break;
      case 'recovering': {
        const state = this.player.action;
        state.remaining -= this.ctx.dt;
        if (state.remaining <= 0) this.player.action = { kind: 'idle' };
        break;
      }
      default:
        break;
    }
  }

  /** Vertical jump motion. Returns true on the frame the player lands. */
  private updateJump(dt: number): boolean {
    const { player } = this;
    if (!player.isAirborne) return false;

    // Same constant-gravity equations as the ball: h += v*dt - 0.5*g*dt^2, then v -= g*dt.
    player.jumpHeight += player.jumpVelocity * dt - 0.5 * PLAYER_JUMP_GRAVITY * dt * dt;
    player.jumpVelocity -= PLAYER_JUMP_GRAVITY * dt;

    if (player.jumpHeight <= 0) {
      player.jumpHeight = 0;
      player.jumpVelocity = 0;
      player.isAirborne = false;
      return true;
    }
    return false;
  }

  /**
   * Keys 1-6 pick a set target zone, 0 clears it. Ignored while serving (the serve controls facing)
   * and while Shift is held (Shift+1-9 are the debug ball presets).
   */
  private updateZoneSelection(): void {
    const { player, input } = this.ctx;
    const serving = player.action.kind === 'serveReady' || player.action.kind === 'serveTiming';
    if (serving || input.isPressed('ShiftLeft') || input.isPressed('ShiftRight')) return;

    for (const [code, zone] of Object.entries(SET_ZONE_KEYS)) {
      if (input.justPressed(code)) player.setZone = zone;
    }
    if (input.justPressed(SET_ZONE_CLEAR_KEY)) player.setZone = null;
  }

  /**
   * While grounded, turn at a limited turn rate (the short way around) toward the selected set zone,
   * or toward the ball if no zone is selected. A selected zone stays in force until another is chosen.
   */
  private updateFacing(dt: number): void {
    const { player, ball } = this.ctx;
    if (player.isAirborne) return; // frozen in the air so it cannot fight the spike aim

    const kind = player.action.kind;
    if (kind === 'serveReady' || kind === 'serveTiming') return; // the serve controls facing

    // What to face: the selected zone's center, measured from where the player stands now, or the ball.
    const focus = player.setZone !== null ? getZoneTarget(player.setZone, player.half) : ball.position;
    const dx = focus.x - player.mesh.position.x;
    const dz = focus.z - player.mesh.position.z;
    if (dx * dx + dz * dz < 0.01) return; // the target is practically on top of the player

    // forward = (-sin yaw, -cos yaw), so the yaw that points at (dx, dz) is atan2(-dx, -dz).
    const targetYaw = Math.atan2(-dx, -dz);
    const difference = shortestAngle(targetYaw - player.yaw);
    const maxTurn = THREE.MathUtils.degToRad(FACING.turnRateDegPerSecond) * dt;
    player.yaw = wrapAngle(player.yaw + THREE.MathUtils.clamp(difference, -maxTurn, maxTurn));
  }

  /** How WASD should behave given what the player is doing. */
  private updateMovementControl(): void {
    const { player } = this;
    const control = player.movement;

    control.speedScale = 1;
    control.allowLeftRight = true;
    control.allowForwardBack = true;
    control.isAirborne = player.isAirborne;

    switch (player.action.kind) {
      case 'setCharge':
      case 'setContact':
        control.speedScale = SET.movementScale;
        break;
      case 'spikePrep':
        control.speedScale = JUMP.movementScale;
        break;
      case 'serveReady':
        control.allowLeftRight = false; // A/D rotate instead
        break;
      case 'serveTiming':
        control.allowLeftRight = false;
        control.allowForwardBack = false;
        break;
      default:
        break;
    }

    // No steering in the air, whatever the action: you drift on your takeoff momentum.
    if (player.isAirborne) {
      control.allowLeftRight = false;
      control.allowForwardBack = false;
    }
  }

  private syncMesh(): void {
    const { player } = this;
    player.mesh.position.y = PLAYER_HEIGHT / 2 + player.jumpHeight;
    player.mesh.rotation.y = player.yaw;
  }

  /** Window lost focus: drop whatever was in progress (and let go of a held ball). */
  private cancelActiveAction(): void {
    const { player, ball } = this.ctx;
    if (player.action.kind === 'serveReady' || player.action.kind === 'serveTiming') ball.isHeld = false;
    if (player.action.kind !== 'idle') player.action = { kind: 'idle' };
  }
}

/** Wraps an angle difference into (-PI, PI] so we always turn the short way. */
function shortestAngle(angle: number): number {
  return wrapAngle(angle);
}

function wrapAngle(angle: number): number {
  let wrapped = angle % (2 * Math.PI);
  if (wrapped > Math.PI) wrapped -= 2 * Math.PI;
  if (wrapped <= -Math.PI) wrapped += 2 * Math.PI;
  return wrapped;
}
