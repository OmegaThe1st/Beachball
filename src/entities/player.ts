import * as THREE from 'three';
import { PlayerState } from '../gameplay/playerState';
import { PlayerAnimator } from './playerAnimator';
import { PlayerLook, PlayerRig } from './playerRig';

/** Draws one player. It reads PlayerState and never writes to it, so animation cannot affect the game. */
export class PlayerVisual {
  readonly object: THREE.Object3D;

  private readonly rig: PlayerRig;
  private readonly animator = new PlayerAnimator();

  constructor(look: PlayerLook) {
    this.rig = new PlayerRig(look);
    this.object = this.rig.root;
  }

  /** @param lookAt what the head follows, in world space (the ball) */
  update(state: PlayerState, lookAt: THREE.Vector3, deltaSeconds: number): void {
    this.animator.update(state, lookAt, deltaSeconds);
    this.rig.apply(this.animator.pose);
    this.object.position.copy(state.position);
  }
}
