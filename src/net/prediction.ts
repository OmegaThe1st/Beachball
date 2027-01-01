import * as THREE from 'three';
import { PlayerState, createPlayerState, wrapAngle } from '../gameplay/playerState';
import { BallState } from '../physics/ballState';
import { updatePlayerFacing } from '../systems/playerFacing';
import { updatePlayerMovement } from '../systems/playerMovement';

/** How quickly a difference from the host's game is made up for, per second. */
const CORRECTION_RATE = 12;
/** A player further off than this was placed somewhere else, so it does not slide there. */
const PLACED_DISTANCE = 2.5;
const REMEMBERED_SECONDS = 1;

/** Where the host's newest snapshot has this machine's player. */
export interface OwnTruth {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  movementScale: number;
  /** It only runs, without an action that moves it or has to fit the ball. */
  isRunning: boolean;
  /** This machine's clock, in milliseconds: the input up to then is in it. */
  inputUntil: number;
}

/**
 * Lets a guest's own player run as soon as the key goes down, instead of a round trip later. It uses the game's own
 * movement code: from where the host last had the player, it runs again through everything held since then, which
 * the host has yet to hear about. Only running is predicted. In an action the player is drawn where the host has
 * it, and small differences fade out. It changes only the drawing: the host decides everything.
 */
export class OwnPrediction {
  private readonly body: PlayerState = createPlayerState('human', 'setter', 0, 0);
  private readonly held: { at: number; seconds: number; x: number; z: number }[] = [];
  private readonly drawn = new THREE.Vector3();
  private readonly error = new THREE.Vector3();
  private drawnYaw = 0;
  private yawError = 0;
  private isPredicting = false;
  private hasDrawn = false;
  private truth: OwnTruth | null = null;
  private isNew = false;

  setTruth(truth: OwnTruth): void {
    this.truth = truth;
    this.isNew = true;
  }

  /**
   * Once a frame, after the controller: `player` comes in as the (slightly old) snapshots have it and goes out
   * as it is drawn. `x` and `z` are the direction sent to the host.
   */
  update(player: PlayerState, ball: BallState, x: number, z: number, seconds: number, now: number): void {
    const { body, drawn, error, held, truth } = this;
    const { action, celebration, walkBack } = player;
    const isShownRunning = action.kind === 'free' || action.kind === 'recover' || (action.kind === 'set' && action.phase === 'ready');
    const canPredict = truth !== null && truth.isRunning && isShownRunning && !celebration && !walkBack;
    const wasPredicting = this.isPredicting;
    this.isPredicting = canPredict;

    if (canPredict && (this.isNew || !wasPredicting)) {
      const before = body.position.clone();
      body.position.copy(truth.position);
      body.velocity.copy(truth.velocity);
      body.movementScale = truth.movementScale;
      for (const each of held) if (each.at > truth.inputUntil) this.run(each.x, each.z, each.seconds);
      if (wasPredicting) error.add(before).sub(body.position);
    }
    this.isNew = false;
    const base = canPredict ? body.position : player.position;
    if (canPredict !== wasPredicting) {
      error.subVectors(drawn, base);
      this.yawError = this.hasDrawn ? wrapAngle(this.drawnYaw - player.yaw) : 0;
    }
    error.y = 0;
    if (!this.hasDrawn || error.length() > PLACED_DISTANCE) error.set(0, 0, 0);
    const kept = Math.exp(-CORRECTION_RATE * seconds);
    error.multiplyScalar(kept);
    this.yawError *= kept;

    if (canPredict) {
      this.run(x, z, seconds);
      player.position.set(body.position.x, player.position.y, body.position.z);
      player.velocity.copy(body.velocity);
    }
    held.push({ at: now, seconds, x, z });
    while (held[0].at < now - REMEMBERED_SECONDS * 1000) held.shift();
    player.position.add(error);

    if (this.hasDrawn && canPredict) {
      player.yaw = this.drawnYaw;
      updatePlayerFacing(player, ball, seconds);
    } else {
      player.yaw = wrapAngle(player.yaw + this.yawError);
    }
    drawn.copy(player.position);
    this.drawnYaw = player.yaw;
    this.hasDrawn = true;
  }

  private run(x: number, z: number, seconds: number): void {
    this.body.commands.moveX = x;
    this.body.commands.moveZ = z;
    updatePlayerMovement(this.body, seconds);
  }
}
