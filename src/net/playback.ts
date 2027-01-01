/** This many recent snapshots decide how long to wait: about four seconds' worth. */
const REMEMBERED = 120;
/** This share of them has to be there in time. The few that are later are bridged by `onlineGame.ts`. */
const IN_TIME = 0.98;
const START_DELAY_MS = 50;
const MARGIN_MS = 4;
const MAX_DELAY_MS = 250;
/** The playhead runs at most this much faster or slower to get where it should be, so nobody sees it. */
const MAX_RATE_CHANGE = 0.12;
const CORRECTION_MS = 200;
/** Further off than this (a frozen tab) it goes there at once. */
const JUMP_MS = 400;

/**
 * Decides which moment of the host's game a guest shows. Snapshots do not arrive evenly, so the guest stays a
 * little behind: just long enough that the next snapshot is nearly always there already. A good connection
 * waits about one snapshot, an uneven one longer. All times are milliseconds; the two machines' clocks have
 * nothing to do with each other, so only the smallest difference seen between them is used.
 */
export class Playback {
  /** The moment shown now, on the host's clock. Null until the first snapshot. */
  playhead: number | null = null;
  private readonly offsets: number[] = [];
  private readonly waits: number[] = [];
  private lastSentAt: number | null = null;
  private delay = START_DELAY_MS;

  /** A snapshot of the host's moment `sentAt` arrived. */
  note(sentAt: number, arrivedAt: number): void {
    remember(this.offsets, arrivedAt - sentAt);
    // It was needed once everything up to the one before it had been shown. A lost one in between counts too.
    if (this.lastSentAt !== null) remember(this.waits, arrivedAt - this.offset - this.lastSentAt);
    this.lastSentAt = sentAt;
    if (this.waits.length === 0) return;
    const sorted = [...this.waits].sort((a, b) => a - b);
    const wait = sorted[Math.min(Math.floor(sorted.length * IN_TIME), sorted.length - 1)];
    this.delay = Math.min(wait + MARGIN_MS, MAX_DELAY_MS);
  }

  /** Moves on by one frame. */
  advance(deltaMs: number, now: number): void {
    if (this.offsets.length === 0) return;
    const wanted = now - this.offset - this.delay;
    const off = this.playhead === null ? Infinity : wanted - (this.playhead + deltaMs);
    if (this.playhead === null || Math.abs(off) > JUMP_MS) this.playhead = wanted;
    else this.playhead += deltaMs * (1 + Math.min(Math.max(off / CORRECTION_MS, -MAX_RATE_CHANGE), MAX_RATE_CHANGE));
  }

  /** The guest's clock minus the host's, plus the fastest trip. */
  private get offset(): number {
    return Math.min(...this.offsets);
  }
}

function remember(list: number[], value: number): void {
  list.push(value);
  if (list.length > REMEMBERED) list.shift();
}
