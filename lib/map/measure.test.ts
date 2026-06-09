// lib/map/measure.test.ts
// Locks the geodesic measurement used by the Map draw tools: distances stay
// within a tight tolerance of known values, ring area matches the spherical
// formula, containment is correct, and the formatters cross their thresholds
// at the right places.

import { describe, expect, it } from 'vitest';
import {
  haversineMeters,
  pathLengthMeters,
  polygonAreaMeters,
  ringCentroid,
  pointInPolygon,
  rectRing,
  circleRing,
  shapeBBox,
  normalizeBBox,
  translateRing,
  transformRing,
  bufferRing,
  formatDistance,
  formatArea,
  type LngLat,
} from './measure';

describe('haversineMeters', () => {
  it('is zero for identical points', () => {
    expect(haversineMeters([10, 20], [10, 20])).toBe(0);
  });

  it('measures ~111.2 km for one degree of latitude', () => {
    const d = haversineMeters([0, 0], [0, 1]);
    expect(d).toBeGreaterThan(111_000);
    expect(d).toBeLessThan(111_400);
  });

  it('is symmetric', () => {
    const a: LngLat = [-80.2, 25.8];
    const b: LngLat = [-80.1, 25.9];
    expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 6);
  });
});

describe('pathLengthMeters', () => {
  it('sums consecutive segments', () => {
    const pts: LngLat[] = [[0, 0], [0, 1], [0, 2]];
    expect(pathLengthMeters(pts)).toBeCloseTo(haversineMeters([0, 0], [0, 1]) * 2, 3);
  });
  it('is zero for fewer than two points', () => {
    expect(pathLengthMeters([[0, 0]])).toBe(0);
    expect(pathLengthMeters([])).toBe(0);
  });
});

describe('polygonAreaMeters', () => {
  it('encloses nothing with fewer than 3 vertices', () => {
    expect(polygonAreaMeters([[0, 0], [1, 1]])).toBe(0);
  });

  it('matches the spherical area of a 1°×1° box at the equator (~12,300 km²)', () => {
    const ring: LngLat[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const km2 = polygonAreaMeters(ring) / 1e6;
    expect(km2).toBeGreaterThan(12_000);
    expect(km2).toBeLessThan(12_500);
  });

  it('is winding-order independent (CW == CCW)', () => {
    const ccw: LngLat[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const cw: LngLat[] = [...ccw].reverse();
    expect(polygonAreaMeters(cw)).toBeCloseTo(polygonAreaMeters(ccw), 3);
  });
});

describe('ringCentroid', () => {
  it('returns the centre of a square', () => {
    const c = ringCentroid([[0, 0], [2, 0], [2, 2], [0, 2]]);
    expect(c[0]).toBeCloseTo(1, 6);
    expect(c[1]).toBeCloseTo(1, 6);
  });
  it('falls back to the average for a collinear (degenerate) ring', () => {
    const c = ringCentroid([[0, 0], [1, 0], [2, 0]]);
    expect(c[0]).toBeCloseTo(1, 6);
    expect(c[1]).toBeCloseTo(0, 6);
  });
  it('midpoints a two-vertex ring', () => {
    expect(ringCentroid([[0, 0], [4, 2]])).toEqual([2, 1]);
  });
});

describe('pointInPolygon', () => {
  const square: LngLat[] = [[0, 0], [4, 0], [4, 4], [0, 4]];
  it('is true for an interior point', () => {
    expect(pointInPolygon([2, 2], square)).toBe(true);
  });
  it('is false for an exterior point', () => {
    expect(pointInPolygon([5, 2], square)).toBe(false);
    expect(pointInPolygon([-1, -1], square)).toBe(false);
  });
  it('handles a concave (L-shaped) polygon', () => {
    // L occupying the bottom strip + left column; the top-right is the notch.
    // Test points dodge the vertex x/y lines (0, 2, 4) to avoid the ray-cast
    // edge-case caveat.
    const ell: LngLat[] = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];
    expect(pointInPolygon([1, 1], ell)).toBe(true);  // bottom strip
    expect(pointInPolygon([3, 1], ell)).toBe(true);  // bottom strip, right
    expect(pointInPolygon([1, 3], ell)).toBe(true);  // left column
    expect(pointInPolygon([3, 3], ell)).toBe(false); // the notch
  });
  it('returns false for a ring with fewer than 3 vertices', () => {
    expect(pointInPolygon([0, 0], [[0, 0], [1, 1]])).toBe(false);
  });
});

describe('rectRing', () => {
  it('returns the 4 axis-aligned corners from two opposite corners', () => {
    expect(rectRing([0, 0], [4, 2])).toEqual([[0, 0], [4, 0], [4, 2], [0, 2]]);
  });
  it('encloses |Δlng·Δlat| worth of area', () => {
    const a = polygonAreaMeters(rectRing([0, 0], [1, 1]));
    expect(a / 1e6).toBeGreaterThan(12_000); // ~1°×1° box at the equator
    expect(a / 1e6).toBeLessThan(12_500);
  });
});

describe('circleRing', () => {
  it('returns `segments` points, each ~radius from the centre', () => {
    const center: LngLat = [-80, 25];
    const ring = circleRing(center, 5000, 48);
    expect(ring).toHaveLength(48);
    for (const p of ring) {
      const d = haversineMeters(center, p);
      expect(d).toBeGreaterThan(4970);
      expect(d).toBeLessThan(5030);
    }
  });
  it('approximates π·r² area', () => {
    const r = 10_000;
    const area = polygonAreaMeters(circleRing([0, 0], r, 128));
    const ideal = Math.PI * r * r;
    expect(area).toBeGreaterThan(ideal * 0.99);
    expect(area).toBeLessThan(ideal * 1.001);
  });
  it('is empty for a non-positive radius', () => {
    expect(circleRing([0, 0], 0)).toEqual([]);
  });
});

describe('shapeBBox / normalizeBBox', () => {
  it('computes the axis-aligned bounds', () => {
    expect(shapeBBox([[1, 2], [5, 0], [3, 7]])).toEqual([1, 0, 5, 7]);
  });
  it('is [0,0,0,0] for an empty ring', () => {
    expect(shapeBBox([])).toEqual([0, 0, 0, 0]);
  });
  it('normalizes a flipped box', () => {
    expect(normalizeBBox([10, 8, 0, 2])).toEqual([0, 2, 10, 8]);
  });
});

describe('translateRing', () => {
  it('shifts every vertex', () => {
    expect(translateRing([[0, 0], [2, 3]], 1, -1)).toEqual([[1, -1], [3, 2]]);
  });
});

describe('transformRing', () => {
  const ring: LngLat[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  it('is identity when src === dst', () => {
    expect(transformRing(ring, [0, 0, 10, 10], [0, 0, 10, 10])).toEqual(ring);
  });
  it('scales 2× about the src origin', () => {
    expect(transformRing([[5, 5]], [0, 0, 10, 10], [0, 0, 20, 20])).toEqual([[10, 10]]);
  });
  it('translates when the box only moves', () => {
    expect(transformRing([[5, 5]], [0, 0, 10, 10], [3, 3, 13, 13])).toEqual([[8, 8]]);
  });
  it('translates (not collapses) a zero-height src axis', () => {
    // a horizontal line moved up by 5 keeps its x, gains +5 y
    expect(transformRing([[2, 0], [8, 0]], [0, 0, 10, 0], [0, 5, 10, 5])).toEqual([[2, 5], [8, 5]]);
  });
});

describe('bufferRing', () => {
  // CCW square, 0.01° on a side, at the equator (so 1° ≈ 111320 m both axes).
  const square: LngLat[] = [[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01]];
  it('returns a copy when meters is 0', () => {
    expect(bufferRing(square, 0)).toEqual(square);
  });
  it('grows the bounds outward by ~the offset for a positive buffer', () => {
    const grown = bufferRing(square, 111.32); // ≈ 0.001°
    const b = shapeBBox(grown);
    expect(b[0]).toBeCloseTo(-0.001, 4); // minLng
    expect(b[1]).toBeCloseTo(-0.001, 4); // minLat
    expect(b[2]).toBeCloseTo(0.011, 4);  // maxLng
    expect(b[3]).toBeCloseTo(0.011, 4);  // maxLat
  });
  it('shrinks the bounds for a negative buffer', () => {
    const before = shapeBBox(square);
    const shrunk = shapeBBox(bufferRing(square, -111.32));
    expect(shrunk[2] - shrunk[0]).toBeLessThan(before[2] - before[0]);
  });
});

describe('formatDistance', () => {
  it('uses metres below 1 km', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(950)).toBe('950 m');
  });
  it('uses one decimal km below 10 km', () => {
    expect(formatDistance(6900)).toBe('6.9 km');
  });
  it('rounds to whole km at and above 10 km', () => {
    expect(formatDistance(12_400)).toBe('12 km');
  });
});

describe('formatArea', () => {
  it('uses sq. m for tiny areas', () => {
    expect(formatArea(8540)).toBe('8,540 sq. m');
  });
  it('uses two-decimal sq. km in the mid range', () => {
    expect(formatArea(31.99e6)).toBe('31.99 sq. km');
  });
  it('groups thousands for very large areas', () => {
    expect(formatArea(1204e6)).toBe('1,204 sq. km');
  });
  it('is 0 for non-positive / non-finite input', () => {
    expect(formatArea(0)).toBe('0 sq. m');
    expect(formatArea(NaN)).toBe('0 sq. m');
  });
});
