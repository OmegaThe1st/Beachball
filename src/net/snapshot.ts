import * as THREE from 'three';
import { PlayerCommands } from '../gameplay/commands';
import { BallReturn } from '../gameplay/ballReturn';
import { MatchStats } from '../gameplay/matchStats';

/**
 * Turns the host's game state into plain JSON and back into a guest's copy of it.
 *
 * - Every object gets an id that stays the same as long as the object lives, so the guest patches the same object
 *   frame after frame. Code that tells things apart by identity (a new contact, the touch a set choice belongs to)
 *   works on the guest exactly as on the host. An object met twice in one snapshot is sent once.
 * - Players and the ball are sent as references, by index.
 * - Commands are never sent: each machine has its own for the player it controls. Match stats are sent separately.
 * - A guest on the far half sees the court turned around (`isTurned`), so that it always plays from the near side
 *   as blue: positions and directions turn half a circle, facings too, and the two halves swap names.
 */

export type Encoded = null | boolean | number | string | Encoded[] | { [key: string]: Encoded };

/** Fields that are never sent: each machine has its own, or only the host needs them. */
const SKIPPED = new Set(['commands', 'stats', 'teams', 'touches', 'ball']);

const round = (value: number): number => Math.round(value * 1e3) / 1e3;

export class SnapshotEncoder {
  private readonly ids = new WeakMap<object, number>();
  private nextId = 1;
  private seen = new Set<number>();

  /** @param refs objects sent as references by index: the players, then the ball */
  constructor(private readonly refs: readonly object[]) {}

  /** Starts a snapshot: an object met again in it is sent as a reference. */
  begin(): void {
    this.seen = new Set();
  }

  value(value: unknown): Encoded {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return round(value);
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) return value.map((each) => this.value(each));
    if (value instanceof THREE.Vector3) return { $v: [round(value.x), round(value.y), round(value.z)] };
    if (typeof value !== 'object') return null;
    const ref = this.refs.indexOf(value);
    if (ref >= 0) return { $r: ref };
    if (value instanceof PlayerCommands || value instanceof MatchStats || value instanceof Map) return null;
    let id = this.ids.get(value);
    if (id === undefined) this.ids.set(value, (id = this.nextId++));
    if (this.seen.has(id)) return { $s: id };
    this.seen.add(id);
    // A guest only has to know that the ball is being brought back, not how.
    return { $o: id, f: value instanceof BallReturn ? {} : this.fields(value) };
  }

  /** A value that can be read without the rest of the snapshot, so it can also be sent along with a later one. */
  standalone(value: unknown): Encoded {
    const { seen } = this;
    this.seen = new Set();
    const encoded = this.value(value);
    this.seen = seen;
    return encoded;
  }

  /** The fields of an object, by name. */
  fields(object: object): { [key: string]: Encoded } {
    const fields: { [key: string]: Encoded } = {};
    for (const [key, field] of Object.entries(object)) {
      if (SKIPPED.has(key) || typeof field === 'function') continue;
      fields[key] = this.value(field);
    }
    return fields;
  }
}

export class SnapshotDecoder {
  private objects = new Map<number, object>();
  private seen = new Map<number, object>();

  /**
   * @param refs where each of the host's references lands here: its players (in this machine's order), then the ball
   * @param isTurned this machine plays the far half: turn the court around
   */
  constructor(
    private readonly refs: readonly object[],
    private readonly isTurned: boolean,
  ) {}

  /** Starts a snapshot. Objects not met in it are forgotten after `finish`. */
  begin(): void {
    this.seen = new Map();
  }

  finish(): void {
    this.objects = this.seen;
  }

  /** Writes encoded fields into an existing object, keeping its own identity and its other fields. */
  patch(target: object, fields: { [key: string]: Encoded }): void {
    const record = target as Record<string, unknown>;
    const isHalves = this.isTurned && 'human' in fields && 'ai' in fields;
    for (const [key, encoded] of Object.entries(fields)) {
      const name = isHalves ? (key === 'human' ? 'ai' : key === 'ai' ? 'human' : key) : key;
      record[name] = this.value(record[name], encoded, key);
    }
    if (this.isTurned && typeof record.x === 'number' && typeof record.z === 'number' && !(target instanceof THREE.Vector3)) {
      // A plain point or direction on the sand, such as a dive's direction.
      record.x = -record.x;
      record.z = -record.z;
    }
  }

  /** Decodes into `current` where it can, so vectors and objects keep their identity. */
  value(current: unknown, encoded: Encoded, key = ''): unknown {
    if (encoded === null) return null;
    if (typeof encoded === 'number') return key === 'yaw' && this.isTurned ? turnedYaw(encoded) : encoded;
    if (typeof encoded === 'string') return this.isTurned ? turnedName(encoded) : encoded;
    if (typeof encoded === 'boolean') return encoded;
    if (Array.isArray(encoded)) {
      const old = Array.isArray(current) ? current : [];
      return encoded.map((each, index) => this.value(old[index], each));
    }
    const vector = encoded.$v as number[] | undefined;
    if (vector) {
      const sign = this.isTurned ? -1 : 1;
      const out = current instanceof THREE.Vector3 ? current : new THREE.Vector3();
      return out.set(sign * vector[0], vector[1], sign * vector[2]);
    }
    if (typeof encoded.$r === 'number') return this.refs[encoded.$r];
    if (typeof encoded.$s === 'number') return this.seen.get(encoded.$s) ?? null;
    const id = encoded.$o as number;
    const fields = encoded.f as { [key: string]: Encoded };
    const object = this.objects.get(id) ?? {};
    this.seen.set(id, object);
    // A reused object loses fields that are gone, such as an optional one that became undefined.
    for (const old of Object.keys(object)) if (!(old in fields)) delete (object as Record<string, unknown>)[old];
    this.patch(object, fields);
    return object;
  }
}

const turnedYaw = (yaw: number): number => THREE.MathUtils.euclideanModulo(yaw + 2 * Math.PI, 2 * Math.PI) - Math.PI;

function turnedName(name: string): string {
  if (name === 'human') return 'ai';
  if (name === 'ai') return 'human';
  return name;
}
