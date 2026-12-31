import * as THREE from 'three';
import { RECEIVE, SERVE, SPIKE } from '../gameplay/actionConfig';
import { secondsToFallTo } from '../gameplay/ballPrediction';
import { PlayerState, ServeAction, SpikeAction, dutyOf } from '../gameplay/playerState';
import { secondsUntilServeHit, secondsUntilServeJump } from '../gameplay/serve';
import {
  approachStart,
  availableSet,
  canStillAttack,
  predictBallPassing,
  secondsSinceTakeoff,
  secondsUntilApproach,
  secondsUntilHit,
} from '../gameplay/spike';
import { BallState } from '../physics/ballState';
import { MarkerMesh, createFlatMesh } from './flatMesh';
import { ShotMarks } from './shotMarks';

const WAIT_COLOR = 0xffe066;
const NOW_COLOR = 0x4dff88;

const CLOSING_SECONDS = 0.7;    // a timing ring starts closing this long before the press...
const CLOSING_GROWTH = 2.5;     // ...and is larger than its final size by this many times that size
const APPROACH_TOLERANCE = 0.1; // seconds around the best moment to start that still show as "now"
const SPOT_RADIUS = 0.45;
const BALL_RING_SIZE = 1.5;     // of the ball's radius, when closed

/**
 * Shows an attack before it happens.
 * Own attack: where to start the approach, and a ring that closes on the moment to press. The first ring is
 * on the sand, for the approach; the second is around the ball, for the hit. Green means now.
 * Other team's attack: every place on the sand the spike may go to (ShotMarks), but not which one it will be.
 */
export class AttackGuide {
  readonly object = new THREE.Group();
  /** Also a ring for the receive. Only the tutorial turns it on, so a match stays hard. */
  showTutorialTiming = false;
  /** The attack's own guides: where to start the approach, the hit's ring, the other team's shots. */
  showAttack = true;
  /** The serve's ring is green only in the perfect window, the one that floats (the tutorial's float serve). */
  showPerfectServe = false;

  private readonly spot = createFlatMesh(new THREE.RingGeometry(SPOT_RADIUS * 0.82, SPOT_RADIUS, 40));
  private readonly approachRing = createFlatMesh(new THREE.RingGeometry(SPOT_RADIUS * 0.93, SPOT_RADIUS, 40));
  private readonly ballRing: MarkerMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1, 40),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false }),
  );
  private readonly shots = new ShotMarks();

  constructor() {
    this.spot.material.opacity = 0.9;
    this.object.add(this.spot, this.approachRing, this.ballRing, this.shots.object);
  }

  update(player: PlayerState, ball: BallState, camera: THREE.Camera, deltaSeconds: number): void {
    this.shots.object.visible = this.showAttack;
    if (this.showAttack) this.shots.update(player, ball, deltaSeconds);
    for (const mesh of [this.spot, this.approachRing, this.ballRing]) mesh.visible = false;
    if (ball.landing !== null) return;
    if (player.action.kind === 'spike') {
      if (this.showAttack) this.guideHit(player, player.action, ball, camera);
    } else if (player.action.kind === 'serve') this.guideServe(player, player.action, ball, camera);
    else if (this.guideReceive(player, ball, camera)) return;
    else if (this.showAttack && dutyOf(player, ball) === 'spiker') this.guideApproach(player, ball);
  }

  private guideApproach(player: PlayerState, ball: BallState): void {
    const choice = availableSet(player, ball);
    if (choice === null || !canStillAttack(player, ball)) return;
    const start = approachStart(player, choice);
    const wait = secondsUntilApproach(player, ball, choice) ?? Infinity;
    const isNow = Math.abs(wait) <= APPROACH_TOLERANCE;

    this.spot.visible = true;
    this.spot.position.set(start.x, this.spot.position.y, start.z);
    this.spot.material.color.set(isNow ? NOW_COLOR : WAIT_COLOR);
    if (wait > CLOSING_SECONDS || wait < -APPROACH_TOLERANCE) return;
    this.approachRing.position.copy(this.spot.position);
    closeRing(this.approachRing, 1, wait, isNow);
  }

  private guideHit(player: PlayerState, action: SpikeAction, ball: BallState, camera: THREE.Camera): void {
    if (action.swing !== null) return;
    const isInAir = secondsSinceTakeoff(action) >= 0;
    // In the air the real meeting of hand and ball is known. Before that, the set's own time is close enough.
    const arrival =
      isInAir && ball.lastTouch?.kind === 'set'
        ? predictBallPassing(player, action, ball).arrival
        : secondsUntilHit(player, ball, action);
    const { tooLate, perfectFrom, perfectTo } = SPIKE.timing[action.tempo];
    if (arrival === null || arrival < tooLate) return;
    const wait = arrival - (perfectFrom + perfectTo) / 2;
    if (wait > CLOSING_SECONDS) return;
    this.ballRing.position.copy(ball.position);
    this.ballRing.quaternion.copy(camera.quaternion);
    const isNow = isInAir && arrival >= perfectFrom && arrival <= perfectTo;
    closeRing(this.ballRing, ball.radius * BALL_RING_SIZE, wait, isNow);
  }

  /**
   * Closes on the middle of the perfect window; green through the whole clean one. Lead is as in the serve. For a jump
   * serve that is just before the top of the jump, because the arm needs a moment to get to the ball.
   * When the jump needs a press, a ring on the sand around the player closes on that one first.
   */
  private guideServe(player: PlayerState, action: ServeAction, ball: BallState, camera: THREE.Camera): void {
    if (action.phase !== 'toss' || action.swing !== null) return;
    const untilJump = secondsUntilServeJump(action);
    if (untilJump !== null) {
      if (untilJump > CLOSING_SECONDS) return;
      this.approachRing.position.set(player.position.x, this.approachRing.position.y, player.position.z);
      closeRing(this.approachRing, 1, untilJump, Math.abs(untilJump) <= SERVE.jumps.topspin.press.good);
      return;
    }
    const lead = secondsUntilServeHit(action, ball);
    const { timing, perfect } = SERVE.shots[action.type];
    const { tooLate, perfectFrom, perfectTo } = timing;
    if (lead === null || lead < tooLate) return;
    const wait = lead - (perfect.from + perfect.to) / 2;
    if (wait > CLOSING_SECONDS) return;
    this.ballRing.position.copy(ball.position);
    this.ballRing.quaternion.copy(camera.quaternion);
    const [from, to] = this.showPerfectServe ? [perfect.from, perfect.to] : [perfectFrom, perfectTo];
    const isNow = lead >= from && lead <= to;
    closeRing(this.ballRing, ball.radius * BALL_RING_SIZE, wait, isNow);
  }

  /**
   * A ball from the other team coming down within reach of a free player: a ring that closes on the moment to
   * press receive. Lead is the seconds until the ball falls to the platform's height, close to the receive's own.
   */
  private guideReceive(player: PlayerState, ball: BallState, camera: THREE.Camera): boolean {
    const { lastTouch } = ball;
    if (!this.showTutorialTiming || player.action.kind !== 'free' || !lastTouch || lastTouch.half === player.half) return false;
    const lead = secondsToFallTo(ball, RECEIVE.platform.height);
    const { tooLate, perfectFrom, perfectTo } = RECEIVE.timing;
    if (lead === null || ball.velocity.y > 0 || lead < tooLate) return false;
    const wait = lead - (perfectFrom + perfectTo) / 2;
    if (wait > CLOSING_SECONDS) return false;
    const dx = ball.position.x + ball.velocity.x * lead - player.position.x;
    const dz = ball.position.z + ball.velocity.z * lead - player.position.z;
    if (Math.hypot(dx, dz) > RECEIVE.maxReach + RECEIVE.platform.forward) return false;
    this.ballRing.position.copy(ball.position);
    this.ballRing.quaternion.copy(camera.quaternion);
    const isNow = lead >= perfectFrom && lead <= perfectTo;
    closeRing(this.ballRing, ball.radius * BALL_RING_SIZE, wait, isNow);
    return true;
  }
}

/** Sizes a ring by the seconds left until the press: large and faint at first, `size` when it is time. */
function closeRing(ring: MarkerMesh, size: number, wait: number, isNow: boolean): void {
  const left = Math.max(wait, 0) / CLOSING_SECONDS;
  ring.visible = true;
  ring.scale.setScalar(size * (1 + CLOSING_GROWTH * left));
  ring.material.opacity = 1 - 0.6 * left;
  ring.material.color.set(isNow ? NOW_COLOR : 0xffffff);
}
