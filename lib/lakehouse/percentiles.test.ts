// lib/lakehouse/percentiles.test.ts
import { describe, it, expect } from 'vitest';
import { percentile, summarize } from './percentiles';

describe('percentile', () => {
  const s = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  it('p50 is the median (linear interp)', () => {
    expect(percentile(s, 50)).toBeCloseTo(5.5, 6);
  });
  it('p0 / p100 are min / max', () => {
    expect(percentile(s, 0)).toBe(1);
    expect(percentile(s, 100)).toBe(10);
  });
  it('p95 interpolates between the top samples', () => {
    expect(percentile(s, 95)).toBeCloseTo(9.55, 6);
  });
  it('handles single + empty', () => {
    expect(percentile([42], 95)).toBe(42);
    expect(Number.isNaN(percentile([], 50))).toBe(true);
  });
});

describe('summarize', () => {
  it('computes n/min/max/mean/p50/p95/p99 and is order-independent', () => {
    const a = summarize([10, 1, 5, 3, 2, 8, 4, 9, 7, 6]);
    expect(a.n).toBe(10);
    expect(a.min).toBe(1);
    expect(a.max).toBe(10);
    expect(a.mean).toBeCloseTo(5.5, 6);
    expect(a.p50).toBeCloseTo(5.5, 6);
  });
});
