import * as THREE from 'three';

/**
 * Timing meters are bars that fill from 0 to 1. Think of a car's rev counter with colored bands:
 * releasing or pressing while the needle is in the green band is "perfect", the yellow band
 * around it is "good", and the outer band is "weak". Outside every band is a miss.
 * Bands are nested: perfect is inside good, which is inside weak.
 */
export interface MeterZones {
  perfect: readonly [number, number];
  good: readonly [number, number];
  weak: readonly [number, number];
}

export type Rating = 'perfect' | 'good' | 'weak' | 'miss';
export type TimingSide = 'early' | 'late' | 'center';

export interface TimingResult {
  rating: Rating;
  side: TimingSide;
  /** 1 inside the perfect band, shrinking smoothly to 0 at the outer edge of the weak band. */
  score: number;
}

/** What the on-screen meter should draw this frame. */
export interface MeterDisplay {
  label: string;
  value: number | null; // 0..1 needle position, or null for a label with no bar
  zones: MeterZones | null;
  feedback: { text: string; kind: 'good' | 'bad' | 'info' } | null;
  lift: number; // meters above the player's head where the meter floats
}

export function rateMeter(value: number, zones: MeterZones): TimingResult {
  const [perfectStart, perfectEnd] = zones.perfect;
  if (value >= perfectStart && value <= perfectEnd) {
    return { rating: 'perfect', side: 'center', score: 1 };
  }

  const isEarly = value < perfectStart;
  const goodEdge = isEarly ? zones.good[0] : zones.good[1];
  const weakEdge = isEarly ? zones.weak[0] : zones.weak[1];
  const distanceOutside = isEarly ? perfectStart - value : value - perfectEnd;
  const falloffWidth = isEarly ? perfectStart - weakEdge : weakEdge - perfectEnd;

  const inGood = isEarly ? value >= goodEdge : value <= goodEdge;
  const inWeak = isEarly ? value >= weakEdge : value <= weakEdge;
  const rating: Rating = inGood ? 'good' : inWeak ? 'weak' : 'miss';

  const score = rating === 'miss' || falloffWidth <= 0
    ? 0
    : THREE.MathUtils.clamp(1 - distanceOutside / falloffWidth, 0, 1);

  return { rating, side: isEarly ? 'early' : 'late', score };
}

/** Short text for the on-screen feedback. */
export function ratingLabel(result: TimingResult): string {
  if (result.rating === 'perfect') return 'PERFECT';
  if (result.rating === 'miss') return 'MISS';
  const side = result.side === 'early' ? 'EARLY' : 'LATE';
  return result.rating === 'good' ? `SLIGHTLY ${side}` : side;
}
