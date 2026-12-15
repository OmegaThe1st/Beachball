import * as THREE from 'three';
import { BLOCK } from '../gameplay/actionConfig';
import { PlayerState } from '../gameplay/playerState';
import { crossingX, setArrivalX, shotTarget, usefulAims } from '../gameplay/spike';
import { BallState } from '../physics/ballState';
import { createFlatMesh } from './flatMesh';

export const SHOT_COLOR = 0xff8466; // a soft coral, which still stands out from the sand
const OPEN_COLOR = 0xffc857;        // warm gold: a shot the block leaves open, so go there
const COVERED_COLOR = 0xffffff;
const shotColor = new THREE.Color(SHOT_COLOR);
const openColor = new THREE.Color(OPEN_COLOR);
const coveredColor = new THREE.Color(COVERED_COLOR);

const SHOT = {
  radius: 0.7,
  ringWidth: 0.07,
  fillOpacity: 0.28,
  ringOpacity: 0.85,
  fadeRate: 8,       // per second: marks come and go gently
  appearScale: 0.55, // a new mark grows from this size
  coverRate: 9,      // per second: how quickly a covered mark folds away
  coveredScale: 0.2, // it shrinks to this before it is gone
  ripple: { seconds: 0.8, growth: 0.9, opacity: 0.7 }, // an open mark sends out a ring, like a beacon
} as const;

/** One possible shot: where it lands, and whether a blocker of the own team is in the air to take it away. */
interface PossibleShot {
  x: number;
  z: number;
  isCovered: boolean;
}

/**
 * Marks on the sand for every place the other team's spike may go, never which one. Once an own blocker is in
 * the air, the shots behind the hands fold away and the ones it leaves open light up gold and pulse: go there.
 */
export class ShotMarks {
  readonly object = new THREE.Group();
  private readonly marks = [0, 1, 2].map(() => new ShotMark());

  constructor() {
    for (const mark of this.marks) this.object.add(mark.object);
  }

  update(player: PlayerState, ball: BallState, deltaSeconds: number): void {
    const shots = possibleShots(player, ball);
    const isBlockUp = shots.some((shot) => shot.isCovered);
    this.marks.forEach((mark, index) => mark.update(shots[index] ?? null, isBlockUp, deltaSeconds));
  }
}

class ShotMark {
  readonly object = new THREE.Group();
  private readonly fill = createFlatMesh(new THREE.CircleGeometry(SHOT.radius, 40));
  private readonly ring = createFlatMesh(new THREE.RingGeometry(SHOT.radius - SHOT.ringWidth, SHOT.radius, 48));
  private readonly ripple = createFlatMesh(new THREE.RingGeometry(SHOT.radius - SHOT.ringWidth / 2, SHOT.radius, 48));
  private shown = 0;   // 0 to 1
  private covered = 0; // 0 to 1
  private open = 0;    // 0 to 1: lit up as the place to go
  private rippleTime = 0;
  private readonly color = new THREE.Color();

  constructor() {
    this.fill.material.map = createSoftDiscTexture();
    this.object.add(this.fill, this.ring, this.ripple);
    this.object.visible = false;
  }

  update(shot: PossibleShot | null, isBlockUp: boolean, deltaSeconds: number): void {
    const ease = (rate: number) => 1 - Math.exp(-rate * deltaSeconds);
    if (shot) {
      if (this.shown < 0.01) this.covered = 0; // a fresh mark starts whole
      this.object.position.set(shot.x, 0, shot.z);
    }
    this.shown += ((shot ? 1 : 0) - this.shown) * ease(SHOT.fadeRate);
    this.covered += ((shot?.isCovered ? 1 : 0) - this.covered) * ease(SHOT.coverRate);
    this.open += ((isBlockUp && shot && !shot.isCovered ? 1 : 0) - this.open) * ease(SHOT.coverRate);
    this.object.visible = this.shown > 0.01;
    if (!this.object.visible) return;

    const { lerp } = THREE.MathUtils;
    const alpha = this.shown * (1 - this.covered);
    const grow = lerp(SHOT.appearScale, 1, this.shown);
    this.object.scale.setScalar(grow * lerp(1, SHOT.coveredScale, this.covered));

    const color = this.color.copy(shotColor).lerp(openColor, this.open);
    color.lerp(coveredColor, this.covered);
    this.fill.material.color.copy(color);
    this.ring.material.color.copy(color);
    this.fill.material.opacity = SHOT.fillOpacity * (1 + this.open) * alpha;
    this.ring.material.opacity = SHOT.ringOpacity * alpha;

    // The beacon: a ring that leaves the mark and fades, again and again, only while the mark is lit.
    this.rippleTime = (this.rippleTime + deltaSeconds) % SHOT.ripple.seconds;
    const progress = this.rippleTime / SHOT.ripple.seconds;
    this.ripple.scale.setScalar(1 + SHOT.ripple.growth * progress);
    this.ripple.material.color.copy(color);
    this.ripple.material.opacity = SHOT.ripple.opacity * (1 - progress) * this.open * alpha;
    this.ripple.visible = this.ripple.material.opacity > 0.01;
  }
}

/** Where the other team's set can be spiked to, or nothing if there is no such set in the air. */
function possibleShots(player: PlayerState, ball: BallState): PossibleShot[] {
  const touch = ball.lastTouch;
  const x = setArrivalX(ball);
  if (x === null || touch === null || touch.half === player.half) return [];
  const blockers = [player, player.teammate].filter(
    (p): p is PlayerState => p !== null && p.action.kind === 'block' && p.action.phase === 'jump',
  );
  return usefulAims(x).map((aim) => {
    const target = shotTarget(touch.half, x, aim);
    const isCovered = blockers.some((b) => Math.abs(crossingX(x, target) - b.position.x) <= BLOCK.maxReach);
    return { ...target, isCovered };
  });
}

/** Even in the middle, fading out only at the very edge, so the ring on top gives the shape. */
function createSoftDiscTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, alpha] of [[0, 0.55], [0.7, 0.85], [0.95, 1], [1, 0]]) {
    gradient.addColorStop(at, `rgba(255,255,255,${alpha})`);
  }
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
