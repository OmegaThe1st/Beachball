// TEMPORARY: shows what the red team has learned about the human's attacks.
import { Habits } from '../gameplay/habits';
import { createDebugPanel } from './debugMode';

export function installHabitsDebug(habits: Habits): void {
  const overlay = createDebugPanel('bottom:8px;left:8px;');
  function refresh(): void {
    overlay.textContent = habits.describe();
    requestAnimationFrame(refresh);
  }
  requestAnimationFrame(refresh);
}
