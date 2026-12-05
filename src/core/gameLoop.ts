// If the tab was in the background, the next frame's delta could be huge (seconds).
// Capping it prevents the player from teleporting when you come back.
const MAX_DELTA_SECONDS = 0.1;

/** Calls `update(deltaSeconds)` then `render()` on every animation frame. */
export function startGameLoop(update: (deltaSeconds: number) => void, render: () => void): void {
  let previousTimeMs = performance.now();

  const frame = (currentTimeMs: number): void => {
    // Clamp to [0, MAX]. The very first frame's timestamp can be slightly EARLIER than the
    // time we started the loop, which would give a negative delta; time never runs backward.
    const rawDeltaSeconds = (currentTimeMs - previousTimeMs) / 1000;
    const deltaSeconds = Math.min(Math.max(rawDeltaSeconds, 0), MAX_DELTA_SECONDS);
    previousTimeMs = currentTimeMs;

    update(deltaSeconds);
    render();
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}
