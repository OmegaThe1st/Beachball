// TEMPORARY tools for practising the spike approach: a setter who stands still and sets every good pass.
// To remove them later: delete this file and its lines in main.ts.

import * as THREE from 'three';
import { SET, SET_POSITIONS, SET_TEMPOS } from '../gameplay/actionConfig';
import { secondsToFallTo } from '../gameplay/ballPrediction';
import { PlayerState } from '../gameplay/playerState';
import { SECONDS_TO_PEAK, secondsSinceTakeoff } from '../gameplay/spike';
import { BallState } from '../physics/ballState';

/** The teammate only shows up while the human is the spiker. N and M choose what they set. */
export function installSpikeDebug(
  player: PlayerState,
  teammate: PlayerState,
  teammateObject: THREE.Object3D,
  ball: BallState,
): void {
  let position = 0;
  let tempo = 0;
  let jumpText = '-';
  let swingText = '-';
  let isMeasured = true;

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyN') position = (position + 1) % SET_POSITIONS.length;
    if (event.code === 'KeyM') tempo = (tempo + 1) % SET_TEMPOS.length;
  });

  const overlay = document.createElement('pre');
  overlay.className = 'debug-panel';
  overlay.style.cssText =
    'position:fixed;bottom:8px;right:8px;margin:0;padding:8px 10px;background:rgba(0,0,0,0.6);color:#fff;' +
    'font:12px/1.4 monospace;pointer-events:none;border-radius:4px;white-space:pre;min-width:270px;';
  document.body.appendChild(overlay);

  /** Compares the top of the jump with the moment the ball comes down to hitting height. */
  const measureJump = (sincePeak: number): string => {
    if (ball.landing) return 'much too late';
    if (ball.lastTouch?.kind !== 'set') return 'much too early (not set yet)';
    const fall = secondsToFallTo(ball, SET.target.height);
    if (fall === null) return 'the set was too low';
    const early = Math.round((fall + sincePeak) * 1000);
    return early >= 0 ? `peak ${early} ms before the ball` : `peak ${-early} ms after the ball`;
  };

  const refresh = (): void => {
    const isActive = teammate.role === 'setter';
    teammateObject.visible = isActive;
    overlay.style.opacity = isActive ? '1' : '0';

    // The teammate chooses with the same commands a person would use, one press per frame.
    const { setChoice } = teammate;
    if (setChoice && setChoice.position !== SET_POSITIONS[position]) teammate.commands.press('cyclePosition');
    if (setChoice && setChoice.tempo !== SET_TEMPOS[tempo]) teammate.commands.press('cycleTempo');

    if (player.action.kind === 'spike') {
      const { swing } = player.action;
      if (swing === null) swingText = '-';
      else if (swing.miss) swingText = `missed (${swing.miss === 'reach' ? 'out of reach' : `too ${swing.miss}`})`;
      else swingText = `${Math.round(swing.offset.length() * 100)} cm off, pressed ${Math.round(swing.lead * 1000)} ms before`;
      const sincePeak = secondsSinceTakeoff(player.action) - SECONDS_TO_PEAK;
      if (sincePeak < 0) isMeasured = false;
      else if (!isMeasured) {
        isMeasured = true;
        jumpText = measureJump(sincePeak);
      }
    }
    overlay.textContent =
      'SPIKE DEBUG (temporary)\n' +
      'V     Pass to the setter\n' +
      `N     Set position: ${SET_POSITIONS[position]}\n` +
      `M     Set tempo:    ${SET_TEMPOS[tempo]}\n` +
      `last jump:  ${jumpText}\n` +
      `last swing: ${swingText}`;
    requestAnimationFrame(refresh);
  };
  requestAnimationFrame(refresh);
}
