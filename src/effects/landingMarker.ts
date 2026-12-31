import * as THREE from 'three';
import { predictLanding } from '../gameplay/ballPrediction';
import { PlayerState } from '../gameplay/playerState';
import { perfectSetSpot } from '../gameplay/set';
import { canStillAttack } from '../gameplay/spike';
import { BallState } from '../physics/ballState';
import { SHOT_COLOR } from './shotMarks';
import { createFlatMesh } from './flatMesh';

const RING_RADIUS = 0.32;
const FADE_RATE = 12; // per second
const LANDING_COLOR = 0xffffff;
const SET_SPOT_COLOR = 0xffe066;
const ATTACK_SIZE = 1.6; // an incoming spike has to be seen at once

/**
 * Helps judge the ball's depth: a ring on the sand where it will land, and a dot straight below it.
 * When `player` can set the ball, the ring turns yellow and shows where to stand for a perfect set instead:
 * the hands meet the ball well before it would land, so the landing spot is the wrong place to run to.
 * While `player` can attack the teammate's set, there is no ring: AttackGuide shows where to go. When it is too
 * late for that, the ring comes back to help with a free ball.
 * There is none for the toss of a serve either: nobody has to run to it, and the timing rings are there.
 * (The sun's shadow falls off to one side, so it cannot be used for that.)
 */
export class LandingMarker {
  readonly object = new THREE.Group();

  private readonly ring = createFlatMesh(new THREE.RingGeometry(RING_RADIUS * 0.8, RING_RADIUS, 32));
  private readonly dot = createFlatMesh(new THREE.CircleGeometry(0.09, 16));
  private opacity = 0;

  constructor() {
    this.object.add(this.ring, this.dot);
  }

  update(ball: BallState, player: PlayerState, deltaSeconds: number): void {
    const setSpot = perfectSetSpot(player, ball);
    const isAttacking = player.action.kind === 'spike' || canStillAttack(player, ball);
    const isOwnSet = ball.lastTouch?.half === player.half;
    const spot = setSpot ?? ((isAttacking && isOwnSet) || isBeingServed(ball) ? null : predictLanding(ball));
    const isAttack = ball.lastTouch?.kind === 'spike' && ball.lastTouch.half !== player.half;
    if (spot) {
      this.ring.position.set(spot.x, this.ring.position.y, spot.z);
      this.ring.material.color.set(setSpot ? SET_SPOT_COLOR : isAttack ? SHOT_COLOR : LANDING_COLOR);
      this.ring.scale.setScalar(isAttack ? ATTACK_SIZE : 1);
    }
    this.dot.position.set(ball.position.x, this.dot.position.y, ball.position.z);

    this.opacity += ((spot ? 1 : 0) - this.opacity) * (1 - Math.exp(-FADE_RATE * deltaSeconds));
    this.ring.material.opacity = 0.75 * this.opacity;
    this.dot.material.opacity = 0.4 * this.opacity;
    this.object.visible = this.opacity > 0.01;
  }
}

/** In the server's hands or tossed, but not hit yet. */
function isBeingServed({ lastTouch }: BallState): boolean {
  if (lastTouch?.kind !== 'serve') return false;
  const action = (lastTouch.by as PlayerState | null)?.action;
  return action?.kind === 'serve' && !action.swing?.hasHit;
}
