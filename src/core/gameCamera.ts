import * as THREE from 'three';
import { PlayerState } from '../gameplay/playerState';
import { BallState } from '../physics/ballState';
import { GRAVITY, HALF_LENGTH, PLAYER_HEIGHT } from '../world/constants';

const PITCH_DEG = 31;          // how far the camera looks down
const FIELD_OF_VIEW_DEG = 36;  // vertical. Smaller = flatter, more zoomed-in perspective
const FOLLOW_SIDEWAYS = 0.45;  // share of the player's sideways movement the camera follows
const FOLLOW_RATE = 8;         // higher = the camera arrives sooner; it always starts and stops softly
const ALSO_SHOW_MARGIN = 0.9; // m nearer the camera than an extra spot, for a ring around it
const FOCUS_RATE = 4;          // slower, for zooming in on a focus and back out of it
const FOCUS_EASE_SECONDS = 1;  // after a focus ends, the camera keeps the slow rate this long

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
 * It backs off for height only, so the zoom does not depend on the window's shape: in a narrow window it
 * slides sideways instead, and the player stays in view before anything else.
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
  private readonly mustSee = [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector3());
  private readonly playerPoints = [this.mustSee[0], this.mustSee[3]]; // near and head in collectMustSee
  private isPlaced = false;
  private sinceFocus = Infinity;

  /**
   * Something to zoom in on, or null for the usual view. The angle stays the same: the camera only comes closer,
   * until a sphere of `radius` around `point` fills the view.
   */
  focus: { point: THREE.Vector3; radius: number } | null = null;
  /** One more spot on the sand to keep in view, such as a ring the tutorial sends the player to, or null. */
  alsoShow: THREE.Vector3 | null = null;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW_DEG, aspect, 0.5, 200);
    const pitch = THREE.MathUtils.degToRad(PITCH_DEG);
    this.camera.rotation.set(-pitch, 0, 0);
    this.up.set(0, Math.cos(pitch), -Math.sin(pitch));
    this.forward.set(0, -Math.sin(pitch), -Math.cos(pitch));
  }

  resize(aspect: number): void {
    if (!(aspect > 0 && aspect < Infinity)) return; // a window folded away to nothing has no shape
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(player: PlayerState, ball: BallState, deltaSeconds: number): void {
    const { focus } = this;
    this.sinceFocus = focus ? 0 : this.sinceFocus + deltaSeconds;
    if (focus) this.collectFocus(focus.point, focus.radius);
    else this.collectMustSee(player, ball);
    this.frame(focus ? focus.point.x : player.position.x * FOLLOW_SIDEWAYS);

    const rate = this.sinceFocus < FOCUS_EASE_SECONDS ? FOCUS_RATE : FOLLOW_RATE;
    if (this.isPlaced) this.glideToWanted(deltaSeconds, rate);
    else this.camera.position.copy(this.wanted);
    this.isPlaced = true;
  }

  /**
   * Moves like a spring with just enough drag never to overshoot (critically damped). This is the
   * exact solution, so it behaves the same at any frame rate:
   *   offset(t) = (offset + push * t) * e^(-rate * t),  where push = velocity + rate * offset
   */
  private glideToWanted(deltaSeconds: number, rate: number): void {
    const { offset, push, velocity } = this;
    const fade = Math.exp(-rate * deltaSeconds);
    offset.subVectors(this.camera.position, this.wanted);
    push.copy(velocity).addScaledVector(offset, rate);

    offset.addScaledVector(push, deltaSeconds).multiplyScalar(fade);
    velocity.copy(push).multiplyScalar(fade).addScaledVector(offset, -rate);
    this.camera.position.copy(this.wanted).add(offset);
  }

  /** The focus and four points around it, across and up the view. */
  private collectFocus(point: THREE.Vector3, radius: number): void {
    const [center, left, right, low, high, extra] = this.mustSee;
    center.copy(point);
    extra.copy(point);
    left.copy(point).addScaledVector(this.right, -radius);
    right.copy(point).addScaledVector(this.right, radius);
    low.copy(point).addScaledVector(this.up, -radius);
    high.copy(point).addScaledVector(this.up, radius);
  }

  private collectMustSee(player: PlayerState, ball: BallState): void {
    const [near, farBaseline, highBall, head, ballPoint, extra] = this.mustSee;
    const { x, y, z } = player.position;
    near.set(x, 0, Math.max(z + SPACE_BEHIND_PLAYER, NEAREST_VIEW_Z));
    farBaseline.set(x * FOLLOW_SIDEWAYS, 0, -HALF_LENGTH);
    highBall.set(x * FOLLOW_SIDEWAYS, USUAL_BALL_HEIGHT, 2);
    head.set(x, y + PLAYER_HEIGHT, z);
    // Its near edge, with room for a ring around it. Without one, a point already in view.
    if (this.alsoShow) extra.set(this.alsoShow.x, 0, this.alsoShow.z + ALSO_SHOW_MARGIN);
    else extra.copy(head);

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
   * limits the position on both sides, and the camera goes forward until the upper and lower limits meet.
   */
  private frame(preferredX: number): void {
    const slopeY = Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW_DEG / 2)) * SAFE_AREA.y;
    const slopeX = (slopeY / SAFE_AREA.y) * this.camera.aspect * SAFE_AREA.x;

    const vertical = this.limitsAlong(this.up, slopeY);
    const sideways = this.limitsAlong(this.right, slopeX);
    let depth = (vertical.high - vertical.low) / (2 * slopeY);
    // The tutorial's zoom and its ring must fit whole, also in a narrow window.
    if (this.focus || this.alsoShow) depth = Math.min(depth, (sideways.high - sideways.low) / (2 * slopeX));
    const height = (vertical.low + vertical.high) / 2;
    const low = sideways.low + slopeX * depth;
    const high = sideways.high - slopeX * depth;
    let x = low <= high ? THREE.MathUtils.clamp(preferredX, low, high) : (low + high) / 2;
    if (low > high && !this.focus) {
      const player = this.limitsAlong(this.right, slopeX, this.playerPoints);
      x = THREE.MathUtils.clamp(x, player.low + slopeX * depth, player.high - slopeX * depth);
    }

    this.wanted.set(x, 0, 0).addScaledVector(this.up, height).addScaledVector(this.forward, depth);
  }

  private limitsAlong(axis: THREE.Vector3, slope: number, points = this.mustSee): { low: number; high: number } {
    let low = -Infinity;
    let high = Infinity;
    for (const point of points) {
      const across = point.dot(axis);
      const into = point.dot(this.forward) * slope;
      low = Math.max(low, across - into);
      high = Math.min(high, across + into);
    }
    return { low, high };
  }
}
