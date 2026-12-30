/** Something a player can be told to do with one press. What it means is up to the actions. */
export type ActionCommand = 'serve' | 'cycleServe' | 'receive' | 'dive' | 'spike' | 'tip' | 'block' | 'cyclePosition' | 'cycleTempo' | 'skip';

/** How long a press waits for its moment before it is forgotten, in game seconds. */
export const COMMAND_QUEUE_SECONDS = 0.15;

interface QueuedCommand {
  command: ActionCommand;
  age: number; // game seconds since the press
}

/**
 * What a player wants to do. A keyboard fills this in for a human; a CPU can fill in the same thing.
 * Movement and actions only ever look at this, so they cannot tell who is in control.
 *
 * Presses wait in a short queue. One made slightly too early (say, while still landing) fires as soon
 * as the player is free, which is what makes actions chain smoothly.
 */
export class PlayerCommands {
  /** Wanted direction on the court in world axes. Length 0 = stand still, 1 = full speed. */
  moveX = 0;
  moveZ = 0;
  /** A block keeps loading while this is true and jumps when it ends. */
  isHoldingBlock = false;
  /**
   * Extra seconds a press may wait. For a player online, whose presses arrive late: they come in already aged by the
   * delay, so the timing is judged from when the key went down, and they need that much longer before they expire.
   */
  allowance = 0;

  private readonly queue: QueuedCommand[] = [];

  /** @param age seconds since the key went down, for a press that arrives late */
  press(command: ActionCommand, age = 0): void {
    this.queue.push({ command, age });
  }

  /** If `command` is waiting, removes the oldest one and returns its age. Otherwise returns null. */
  take(command: ActionCommand): number | null {
    const index = this.queue.findIndex((queued) => queued.command === command);
    return index === -1 ? null : this.queue.splice(index, 1)[0].age;
  }

  /** Ages the waiting presses and drops expired ones. Call once per frame, after the actions had their chance. */
  endFrame(deltaSeconds: number): void {
    for (const queued of this.queue) queued.age += deltaSeconds;
    while (this.queue.length > 0 && this.queue[0].age > COMMAND_QUEUE_SECONDS + this.allowance) this.queue.shift();
  }

  /** Forgets every waiting press, so a press meant for one role or rally cannot fire in the next. */
  clearQueue(): void {
    this.queue.length = 0;
  }

  /** The waiting presses, oldest first (for debug display). */
  get waiting(): readonly Readonly<QueuedCommand>[] {
    return this.queue;
  }
}
