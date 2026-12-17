import * as THREE from 'three';
import { PlayerState } from '../gameplay/playerState';
import { PlayerAnimator } from './playerAnimator';
import { ShowcaseFrame } from './showcaseIdle';
import { ANKLE_HEIGHT, PlayerLook, PlayerRig } from './playerRig';

const FOOT_LIFTED = 0.04; // meters above standing. Lower than this, a foot never really left the sand

/** Draws one player. It reads PlayerState and never writes to it, so animation cannot affect the game. */
export class PlayerVisual {
  readonly object: THREE.Object3D;
  /** How many feet came down on the sand on this frame, for the sound of the steps. */
  feetLanded = 0;

  private readonly rig: PlayerRig;
  private readonly animator = new PlayerAnimator();
  private readonly isFootUp: [boolean, boolean] = [false, false];

  constructor(look: PlayerLook) {
    this.rig = new PlayerRig(look);
    this.object = this.rig.root;
  }

  /** The start screen's idle for this player, or null in the game. */
  set showcase(frame: ShowcaseFrame | null) {
    this.animator.showcase = frame;
  }

  /** @param lookAt what the head follows, in world space (the ball) */
  update(state: PlayerState, lookAt: THREE.Vector3, deltaSeconds: number): void {
    this.animator.update(state, lookAt, deltaSeconds);
    this.rig.apply(this.animator.pose);
    this.object.position.copy(state.position);

    this.feetLanded = 0;
    this.animator.pose.feet.forEach(({ ankle }, index) => {
      const height = state.position.y + ankle.y - ANKLE_HEIGHT;
      if (height > FOOT_LIFTED) this.isFootUp[index] = true;
      else if (height < FOOT_LIFTED / 2 && this.isFootUp[index]) {
        this.isFootUp[index] = false;
        this.feetLanded += 1;
      }
    });
  }
}
