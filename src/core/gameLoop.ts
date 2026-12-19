// If the tab was in the background, the next frame's delta could be huge (seconds).
// Capping it prevents the player from teleporting when you come back.
const MAX_DELTA_SECONDS = 0.1;

const HIDDEN_FRAME_MS = 1000 / 60;

/**
 * Calls `update(deltaSeconds)` then `render()` on every animation frame. In a hidden tab the browser stops those
 * frames; while `runsHidden` says so, the updates then go on without drawing.
 */
export function startGameLoop(update: (deltaSeconds: number) => void, render: () => void, runsHidden: () => boolean): void {
  let previousTimeMs = performance.now();

  const step = (currentTimeMs: number): void => {
    // Clamp to [0, MAX]. The very first frame's timestamp can be slightly EARLIER than the
    // time we started the loop, which would give a negative delta; time never runs backward.
    const rawDeltaSeconds = (currentTimeMs - previousTimeMs) / 1000;
    const deltaSeconds = Math.min(Math.max(rawDeltaSeconds, 0), MAX_DELTA_SECONDS);
    previousTimeMs = currentTimeMs;

    update(deltaSeconds);
  };
  const frame = (currentTimeMs: number): void => {
    step(currentTimeMs);
    render();
    requestAnimationFrame(frame);
  };

  // Timers of a hidden page are slowed to one a second, but not those of a worker.
  let ticker: Worker | null = null;
  const watchHidden = (): void => {
    ticker?.terminate();
    ticker = null;
    if (!document.hidden) return;
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${HIDDEN_FRAME_MS})`], { type: 'text/javascript' }));
    ticker = new Worker(url);
    ticker.onmessage = () => {
      if (document.hidden && runsHidden()) step(performance.now());
    };
  };
  document.addEventListener('visibilitychange', watchHidden);
  watchHidden();

  requestAnimationFrame(frame);
}
