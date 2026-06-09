// components/workspace/tabs/map/shapeHit.test.ts
// Locks shape pick behaviour: areas hit by fill or outline, lines by proximity
// to a segment, points by proximity to the pin, and the topmost shape wins.

import { describe, expect, it } from 'vitest';
import { hitTestShapes } from './shapeHit';
import type { DrawnShape } from './shapeGeo';
import type { LngLat } from '@/lib/map/measure';

// Identity projection — screen px == lng/lat units, so tests read directly.
const project = (ll: LngLat) => ({ x: ll[0], y: ll[1] });
const at = (x: number, y: number) => ({ x, y });

const area: DrawnShape = { id: 'area', kind: 'polygon', ring: [[0, 0], [10, 0], [10, 10], [0, 10]] };
const line: DrawnShape = { id: 'line', kind: 'line', ring: [[0, 0], [20, 0]] };
const point: DrawnShape = { id: 'pt', kind: 'point', ring: [[5, 5]] };

describe('hitTestShapes', () => {
  it('hits an area when the click is inside the fill', () => {
    expect(hitTestShapes([area], [5, 5], at(5, 5), project)?.id).toBe('area');
  });
  it('hits an area when the click is near the outline (but outside)', () => {
    expect(hitTestShapes([area], [10.05, 5], at(10.05, 5), project, 8)?.id).toBe('area');
  });
  it('misses an area when the click is well outside', () => {
    expect(hitTestShapes([area], [50, 50], at(50, 50), project)).toBeNull();
  });
  it('hits a line near a segment', () => {
    expect(hitTestShapes([line], [10, 0.5], at(10, 0.5), project, 8)?.id).toBe('line');
  });
  it('misses a line that is far from every segment', () => {
    expect(hitTestShapes([line], [10, 40], at(10, 40), project, 8)).toBeNull();
  });
  it('hits a point near the pin', () => {
    expect(hitTestShapes([point], [5, 9], at(5, 9), project)?.id).toBe('pt'); // dist 4 ≤ slop
  });
  it('returns the topmost (last-drawn) overlapping shape', () => {
    const lower: DrawnShape = { id: 'lo', kind: 'rectangle', ring: [[0, 0], [10, 0], [10, 10], [0, 10]] };
    const upper: DrawnShape = { id: 'hi', kind: 'polygon', ring: [[2, 2], [8, 2], [8, 8], [2, 8]] };
    expect(hitTestShapes([lower, upper], [5, 5], at(5, 5), project)?.id).toBe('hi');
  });
  it('returns null for no shapes', () => {
    expect(hitTestShapes([], [0, 0], at(0, 0), project)).toBeNull();
  });
});
