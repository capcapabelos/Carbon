// lib/map/overlap.test.ts
// Locks the screen-space overlap grouping: transitive chains collapse into
// one stack, distant pins stay separate, and only groups of ≥2 are returned.

import { describe, expect, it } from 'vitest';
import { computeStacks } from './overlap';

const pt = (id: string, x: number, y: number) => ({ id, x, y });
const project = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });

describe('computeStacks', () => {
  it('groups two pins within px into a shared 2-member stack', () => {
    const s = computeStacks([pt('a', 0, 0), pt('b', 10, 0)], project, 18);
    expect(s.get('a')?.map((p) => p.id).sort()).toEqual(['a', 'b']);
    expect(s.get('b')?.length).toBe(2);
  });

  it('does NOT group pins farther apart than px', () => {
    expect(computeStacks([pt('a', 0, 0), pt('b', 100, 0)], project, 18).size).toBe(0);
  });

  it('collapses a TRANSITIVE chain A·B·C into one stack (A–C exceeds px)', () => {
    const s = computeStacks([pt('a', 0, 0), pt('b', 15, 0), pt('c', 30, 0)], project, 18);
    expect(s.get('a')?.length).toBe(3);
    expect(new Set(s.get('b')?.map((p) => p.id))).toEqual(new Set(['a', 'b', 'c']));
  });

  it('keeps separate clusters separate', () => {
    const s = computeStacks([pt('a', 0, 0), pt('b', 5, 0), pt('x', 500, 500), pt('y', 505, 500)], project, 18);
    expect(s.get('a')?.length).toBe(2);
    expect(s.get('x')?.length).toBe(2);
    expect(s.get('a')?.some((p) => p.id === 'x')).toBe(false);
  });

  it('skips points that fail to project (null / NaN) and groups the rest', () => {
    const proj = (p: any) => (p.id === 'bad' ? null : { x: p.x, y: p.y });
    const s = computeStacks([pt('a', 0, 0), { id: 'bad', x: 0, y: 0 }, pt('b', 5, 0)], proj, 18);
    expect(s.has('bad')).toBe(false);
    expect(s.get('a')?.length).toBe(2);
  });

  it('returns empty for fewer than 2 items', () => {
    expect(computeStacks([pt('a', 0, 0)], project, 18).size).toBe(0);
    expect(computeStacks([], project, 18).size).toBe(0);
  });
});
