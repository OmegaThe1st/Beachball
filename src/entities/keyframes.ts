import { followCurve } from '../gameplay/curve';

/** A pose at a moment: named numbers plus `at`, in seconds. */
export type Keyframe<Name extends string> = { at: number } & Record<Name, number>;

/**
 * Reads one value from a list of keyframes (sorted by time) at `time`. The motion passes through every
 * keyframe without stopping at it, and never goes beyond the keyframed values.
 */
export function sampleKeyframes<Name extends string>(
  keys: readonly Keyframe<Name>[],
  name: Name,
  time: number,
): number {
  const valueAt = (index: number): number => (keys[index] as Record<Name, number>)[name];
  const slopeAfter = (index: number): number =>
    (valueAt(index + 1) - valueAt(index)) / (keys[index + 1].at - keys[index].at);

  const last = keys.length - 1;
  if (time <= keys[0].at) return valueAt(0);
  if (time >= keys[last].at) return valueAt(last);

  // How fast the value changes at a keyframe. Zero at turning points and both ends, so nothing overshoots.
  const speedAt = (index: number): number => {
    if (index === 0 || index === last) return 0;
    const before = slopeAfter(index - 1);
    const after = slopeAfter(index);
    if (before * after <= 0) return 0;
    return Math.sign(before) * Math.min(Math.abs(before + after) / 2, 3 * Math.abs(before), 3 * Math.abs(after));
  };

  const next = keys.findIndex((key) => key.at > time);
  const from = next - 1;
  const start = keys[from].at;
  return followCurve(valueAt(from), speedAt(from), valueAt(next), speedAt(next), keys[next].at - start, time - start)
    .position;
}
