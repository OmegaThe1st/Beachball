import type { Encoded } from './snapshot';

/**
 * Sends only what changed between two snapshots. It works on the plain encoded data, so nothing else has to know:
 * the guest rebuilds the full snapshot before decoding it. Messages arrive in order and none are lost, so both
 * sides always compare with the same previous snapshot.
 *
 * null: nothing changed. [0, value]: a new value. [1, changes by key, removed keys]: an object or array of which
 * only some parts changed.
 */
export type Patch = null | [0, Encoded] | [1, { [key: string]: Patch }, string[]];

type Tree = { [key: string]: Encoded };
const isTree = (value: Encoded): value is Tree | Encoded[] => typeof value === 'object' && value !== null;

export function diff(before: Encoded, after: Encoded): Patch {
  if (before === after) return null;
  if (!isTree(before) || !isTree(after) || Array.isArray(before) !== Array.isArray(after)) return [0, after];
  if (Array.isArray(before) && before.length !== (after as Encoded[]).length) return [0, after];
  const [old, now] = [before as Tree, after as Tree];
  const changes: { [key: string]: Patch } = {};
  for (const key of Object.keys(now)) {
    const change: Patch = key in old ? diff(old[key], now[key]) : [0, now[key]];
    if (change !== null) changes[key] = change;
  }
  const removed = Object.keys(old).filter((key) => !(key in now));
  return Object.keys(changes).length === 0 && removed.length === 0 ? null : [1, changes, removed];
}

/** The snapshot after `before`. Never changes `before`, which may still be waiting to be shown. */
export function applyPatch(before: Encoded, patch: Patch): Encoded {
  if (patch === null) return before;
  if (patch[0] === 0) return patch[1];
  const after = (Array.isArray(before) ? [...before] : { ...(before as Tree) }) as Tree;
  for (const [key, change] of Object.entries(patch[1])) after[key] = applyPatch(after[key] ?? null, change);
  for (const key of patch[2]) delete after[key];
  return after;
}
