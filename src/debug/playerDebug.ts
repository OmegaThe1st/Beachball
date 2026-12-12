// TEMPORARY readout of the human player's state and waiting key presses.
// To remove it later: delete this file and its two lines in main.ts.

import { GameClock } from '../core/gameClock';
import { startServe } from '../gameplay/serve';
import { PlayerState, dutyOf, setRole } from '../gameplay/playerState';
import { BallState } from '../physics/ballState';

export function installPlayerDebug(player: PlayerState, clock: GameClock, ball: BallState): void {
  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyF') startServe(player, ball);
    if (event.code !== 'KeyP') return;
    const previous = player.role;
    setRole(player, previous === 'setter' ? 'spiker' : 'setter');
    if (player.teammate) setRole(player.teammate, previous); // a team always has one of each
  });

  const overlay = document.createElement('pre');
  overlay.className = 'debug-panel';
  overlay.style.cssText =
    'position:fixed;top:8px;right:8px;margin:0;padding:8px 10px;background:rgba(0,0,0,0.6);color:#fff;' +
    'font:12px/1.4 monospace;pointer-events:none;border-radius:4px;white-space:pre;min-width:270px;';
  document.body.appendChild(overlay);

  const KEYS = {
    setter: 'Space receive, J position, K tempo',
    spiker: 'Space receive, J approach, J hit',
  };

  const refresh = (): void => {
    const duty = dutyOf(player, ball);
    const waiting = player.commands.waiting
      .map(({ command, age }) => `${command} (${Math.round(age * 1000)} ms)`)
      .join(', ');
    const { lastContact } = player;
    const percent = (value: number): string => `${Math.round(value * 100)}%`;
    const contactText = lastContact
      ? `${percent(lastContact.quality)} ${lastContact.verdict}\n` +
        `  positioning ${percent(lastContact.positioning)}\n` +
        (lastContact.kind !== 'set'
          ? `  timing ${percent(lastContact.timing)} (pressed ${Math.round(lastContact.lead * 1000)} ms before)`
          : '')
      : '-';
    overlay.textContent =
      'PLAYER DEBUG (temporary)\n' +
      'WASD  Move\n' +
      'F     Serve (J toss, J hit)\n' +
      'P     Switch role\n' +
      'C     Switch camera (new / old)\n' +
      'H     Hide / show these panels\n' +
      `\nrole:   ${player.role}${duty === player.role ? '' : ` (now: ${duty})`}\n` +
      `keys:   ${player.action.kind === 'serve' ? 'A/D aim, J toss, J hit' : KEYS[duty]}\n` +
      `speed:  ${player.velocity.length().toFixed(2)} m/s\n` +
      `facing: ${Math.round((player.yaw * 180) / Math.PI) || 0} deg\n` +
      `action: ${player.action.kind}\n` +
      `clock:  ${clock.time.toFixed(1)} s\n` +
      `queued: ${waiting || '-'}\n` +
      `last ${lastContact?.kind ?? 'contact'}: ${contactText}`;
    requestAnimationFrame(refresh);
  };
  requestAnimationFrame(refresh);
}
