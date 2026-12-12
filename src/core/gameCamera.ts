import * as THREE from 'three';
import { PlayerState } from '../gameplay/playerState';
import { BallState } from '../physics/ballState';
import { GRAVITY, HALF_LENGTH, PLAYER_HEIGHT } from '../world/constants';

const PITCH_DEG = 31;          // how far the camera looks down
const FIELD_OF_VIEW_DEG = 36;  // vertical. Smaller = flatter, more zoomed-in perspective
const FOLLOW_SIDEWAYS = 0.45;  // share of the player's sideways movement the camera follows
const FOLLOW_RATE = 8;         // higher = the camera arrives sooner; it always starts and stops softly

// Everything that has to stay on screen must fit inside this share of it (1 = right to the edge).
const SAFE_AREA = { x: 0.9, y: 0.92 };

// Always shown, so the view only moves when the action goes beyond it.
const NEAREST_VIEW_Z = 5.6;    // sand toward the camera that is always visible
const SPACE_BEHIND_PLAYER = 0.9;
const USUAL_BALL_HEIGHT = 4.4; // balls up to this height over the human's half never move the camera

/**
 * The match camera: behind and above the human's half, looking at the far one. Its angle never changes,
 * which keeps the court easy to read. It only slides and backs off, just far enough to keep the player,
 * the far baseline and the ball in view. For a rising ball it frames the top of the flight right
 * away, so one smooth move covers the whole arc instead of chasing the ball up.
 */
export class GameCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly right = new THREE.Vector3(1, 0, 0);
  private readonly up = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly wanted = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private readonly mustSee = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
  private isPlaced = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW_DEG, aspect, 0.5, 200);
    const pitch = THREE.MathUtils.degToRad(PITCH_DEG);
    this.camera.rotation.set(-pitch, 0, 0);
    this.up.set(0, Math.cos(pitch), -Math.sin(pitch));
    this.forward.set(0, -Math.sin(pitch), -Math.cos(pitch));
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(player: PlayerState, ball: BallState, deltaSeconds: number): void {
    this.collectMustSee(player, ball);
    this.frame(player.position.x * FOLLOW_SIDEWAYS);

    if (this.isPlaced) this.glideToWanted(deltaSeconds);
    else this.camera.position.copy(this.wanted);
    this.isPlaced = true;
  }

  /**
   * Moves like a spring with just enough drag never to overshoot (critically damped). This is the
   * exact solution, so it behaves the same at any frame rate:
   *   offset(t) = (offset + push * t) * e^(-rate * t),  where push = velocity + rate * offset
   */
  private glideToWanted(deltaSeconds: number): void {
    const { offset, push, velocity } = this;
    const fade = Math.exp(-FOLLOW_RATE * deltaSeconds);
    offset.subVectors(this.camera.position, this.wanted);
    push.copy(velocity).addScaledVector(offset, FOLLOW_RATE);

    offset.addScaledVector(push, deltaSeconds).multiplyScalar(fade);
    velocity.copy(push).multiplyScalar(fade).addScaledVector(offset, -FOLLOW_RATE);
    this.camera.position.copy(this.wanted).add(offset);
  }

  private collectMustSee(player: PlayerState, ball: BallState): void {
    const [near, farBaseline, highBall, head, ballPoint] = this.mustSee;
    const { x, y, z } = player.position;
    near.set(x, 0, Math.max(z + SPACE_BEHIND_PLAYER, NEAREST_VIEW_Z));
    farBaseline.set(x * FOLLOW_SIDEWAYS, 0, -HALF_LENGTH);
    highBall.set(x * FOLLOW_SIDEWAYS, USUAL_BALL_HEIGHT, 2);
    head.set(x, y + PLAYER_HEIGHT, z);

    // A dead ball no longer matters, so the camera goes back to the player.
    if (ball.landing !== null) {
      ballPoint.copy(head);
      return;
    }
    const rise = ball.velocity.y > 0 ? ball.velocity.y ** 2 / (2 * GRAVITY) : 0;
    ballPoint.copy(ball.position);
    ballPoint.y += rise + ball.radius;
  }

  /**
   * Finds the closest camera position that shows every must-see point. A point is on screen when its
   * offset across the view is at most `slope` times its distance into the view. Each point therefore
   * limits the position on both sides, and the camera goes forward until the two limits meet.
   */
  private frame(preferredX: number): void {
    const slopeY = Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW_DEG / 2)) * SAFE_AREA.y;
    const slopeX = (slopeY / SAFE_AREA.y) * this.camera.aspect * SAFE_AREA.x;

    const vertical = this.limitsAlong(this.up, slopeY);
    const sideways = this.limitsAlong(this.right, slopeX);
    const depth = Math.min(
      (vertical.high - vertical.low) / (2 * slopeY),
      (sideways.high - sideways.low) / (2 * slopeX),
    );
    const height = (vertical.low + vertical.high) / 2;
    const x = THREE.MathUtils.clamp(preferredX, sideways.low + slopeX * depth, sideways.high - slopeX * depth);

    this.wanted.set(x, 0, 0).addScaledVector(this.up, height).addScaledVector(this.forward, depth);
  }

  private limitsAlong(axis: THREE.Vector3, slope: number): { low: number; high: number } {
    let low = -Infinity;
    let high = Infinity;
    for (const point of this.mustSee) {
      const across = point.dot(axis);
      const into = point.dot(this.forward) * slope;
      low = Math.max(low, across - into);
      high = Math.min(high, across + into);
    }
    return { low, high };
  }
}
