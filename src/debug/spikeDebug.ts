// TEMPORARY tools for practising the spike: choose what the CPU setter sets, and read how the last jump went.
// To remove them later: delete this file and its lines in main.ts.

import { SET, SET_POSITIONS, SET_TEMPOS } from '../gameplay/actionConfig';
import { secondsToFallTo } from '../gameplay/ballPrediction';
import { PlayerState } from '../gameplay/playerState';
import { SECONDS_TO_PEAK, secondsSinceTakeoff } from '../gameplay/spike';
import { CpuController } from '../input/cpuController';
import { BallState } from '../physics/ballState';

/** N and M fix what the CPU setters of both teams set, or leave it to them. */
export function installSpikeDebug(
  player: PlayerState,
  setters: CpuController[],
  ball: BallState,
): void {
  const [cpu] = setters;
  let jumpText = '-';
  let swingText = '-';
  let isMeasured = true;

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const position = event.code === 'KeyN' ? nextOrAny(SET_POSITIONS, cpu.setPosition) : cpu.setPosition;
    const tempo = event.code === 'KeyM' ? nextOrAny(SET_TEMPOS, cpu.setTempo) : cpu.setTempo;
    for (const setter of setters) {
      setter.setPosition = position;
      setter.setTempo = tempo;
    }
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
      `N     Set position: ${cpu.setPosition ?? 'any'}\n` +
      `M     Set tempo:    ${cpu.setTempo ?? 'any'}\n` +
      `last jump:  ${jumpText}\n` +
      `last swing: ${swingText}`;
    requestAnimationFrame(refresh);
  };
  requestAnimationFrame(refresh);
}

/** Goes through the options one by one, then back to null, which means any. */
function nextOrAny<T>(options: readonly T[], current: T | null): T | null {
  return current === null ? options[0] : (options[options.indexOf(current) + 1] ?? null);
}
