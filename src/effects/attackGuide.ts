import * as THREE from 'three';
import { SET, SPIKE } from '../gameplay/actionConfig';
import { secondsToFallTo } from '../gameplay/ballPrediction';
import { PlayerState, SpikeAction, dutyOf } from '../gameplay/playerState';
import {
  approachStart,
  availableSet,
  canStillAttack,
  predictBallPassing,
  secondsSinceTakeoff,
  secondsUntilApproach,
  secondsUntilHit,
  shotTarget,
  usefulAims,
} from '../gameplay/spike';
import { BallState } from '../physics/ballState';
import { MarkerMesh, createFlatMesh } from './flatMesh';

const WAIT_COLOR = 0xffe066;
const NOW_COLOR = 0x4dff88;
export const SHOT_COLOR = 0xff8466; // a soft coral, which still stands out from the sand

const CLOSING_SECONDS = 0.7;    // a timing ring starts closing this long before the press...
const CLOSING_GROWTH = 2.5;     // ...and is larger than its final size by this many times that size
const APPROACH_TOLERANCE = 0.1; // seconds around the best moment to start that still show as "now"
const SPOT_RADIUS = 0.45;
const BALL_RING_SIZE = 1.5;     // of the ball's radius, when closed
const SHOT_RADIUS = 0.75;
const SHOT_OPACITY = 0.75;
const SHOT_FADE_RATE = 7;        // per second: the spots come and go gently

/**
 * Shows an attack before it happens.
 * Own attack: where to start the approach, and a ring that closes on the moment to press. The first ring is
 * on the sand, for the approach; the second is around the ball, for the hit. Green means now.
 * Other team's attack: every place on the sand the spike may go to, but not which one it will be.
 */
export class AttackGuide {
  readonly object = new THREE.Group();

  private readonly spot = createFlatMesh(new THREE.RingGeometry(SPOT_RADIUS * 0.82, SPOT_RADIUS, 40));
  private readonly approachRing = createFlatMesh(new THREE.RingGeometry(SPOT_RADIUS * 0.93, SPOT_RADIUS, 40));
  private readonly ballRing: MarkerMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1, 40),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false }),
  );
  private readonly shots = [0, 1, 2].map(() => createFlatMesh(new THREE.CircleGeometry(SHOT_RADIUS, 32), SHOT_COLOR));

  constructor() {
    this.spot.material.opacity = 0.9;
    const glow = createGlowTexture();
    for (const shot of this.shots) {
      shot.material.map = glow;
      shot.material.opacity = 0;
    }
    this.object.add(this.spot, this.approachRing, this.ballRing, ...this.shots);
  }

  update(player: PlayerState, ball: BallState, camera: THREE.Camera, deltaSeconds: number): void {
    this.showShots(player, ball, deltaSeconds);
    for (const mesh of [this.spot, this.approachRing, this.ballRing]) mesh.visible = false;
    if (ball.landing !== null) return;
    if (player.action.kind === 'spike') this.guideHit(player, player.action, ball, camera);
    else if (dutyOf(player, ball) === 'spiker') this.guideApproach(player, ball);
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

  private showShots(player: PlayerState, ball: BallState, deltaSeconds: number): void {
    const targets = possibleShots(player, ball);
    const fade = 1 - Math.exp(-SHOT_FADE_RATE * deltaSeconds);
    this.shots.forEach((shot, index) => {
      const target = targets[index];
      if (target) shot.position.set(target.x, shot.position.y, target.z);
      shot.material.opacity += ((target ? SHOT_OPACITY : 0) - shot.material.opacity) * fade;
      shot.visible = shot.material.opacity > 0.01;
    });
  }
}

/** Where the other team's set can be spiked to, or nothing if there is no such set in the air. */
function possibleShots(player: PlayerState, ball: BallState): { x: number; z: number }[] {
  const touch = ball.lastTouch;
  if (ball.landing !== null || touch?.kind !== 'set' || touch.half === player.half) return [];
  const fall = secondsToFallTo(ball, SET.target.height);
  if (fall === null || fall < 0) return [];
  const x = ball.position.x + ball.velocity.x * fall;
  return usefulAims(x).map((aim) => shotTarget(touch.half, x, aim));
}

/** A faint disc with a brighter rim, soft on both sides. */
function createGlowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, alpha] of [[0, 0.1], [0.5, 0.22], [0.7, 0.85], [0.76, 0.85], [1, 0]]) {
    gradient.addColorStop(at, `rgba(255,255,255,${alpha})`);
  }
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/** Sizes a ring by the seconds left until the press: large and faint at first, `size` when it is time. */
function closeRing(ring: MarkerMesh, size: number, wait: number, isNow: boolean): void {
  const left = Math.max(wait, 0) / CLOSING_SECONDS;
  ring.visible = true;
  ring.scale.setScalar(size * (1 + CLOSING_GROWTH * left));
  ring.material.opacity = 1 - 0.6 * left;
  ring.material.color.set(isNow ? NOW_COLOR : 0xffffff);
}
