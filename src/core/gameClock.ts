/**
 * The one clock the whole game runs on. Everything that happens in the match (players, ball, input
 * queue, timing windows) uses the seconds it hands out, so slow motion affects all of it equally
 * and two things can always be compared in time (for example, the set's arrival and the spiker's jump).
 */
export class GameClock {
  /** 1 = normal speed, 0.25 = quarter speed. */
  timeScale = 1;
  /** Game seconds since the page loaded. */
  time = 0;

  /** Turns a frame's real seconds into game seconds and advances `time`. */
  tick(realDeltaSeconds: number): number {
    const deltaSeconds = realDeltaSeconds * this.timeScale;
    this.time += deltaSeconds;
    return deltaSeconds;
  }
}
