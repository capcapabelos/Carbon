// lib/lakehouse/percentiles.ts
// Latency percentile math for the Stage 0b P3 bench (scripts/iceberg-read-bench.ts).
// Pure + unit-tested so the gate numbers are trustworthy.

export interface LatencyStats {
  n: number;
  min: number;
  max: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
}

/** Linear-interpolated percentile over a SORTED ascending array. p in [0,100]. */
export function percentile(sortedAsc: number[], p: number): number {
  const n = sortedAsc.length;
  if (n === 0) return NaN;
  if (n === 1) return sortedAsc[0];
  const idx = (p / 100) * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  const frac = idx - lo;
  return sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac;
}

export function summarize(values: number[]): LatencyStats {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const mean = n ? s.reduce((a, b) => a + b, 0) / n : NaN;
  return {
    n,
    min: n ? s[0] : NaN,
    max: n ? s[n - 1] : NaN,
    mean,
    p50: percentile(s, 50),
    p95: percentile(s, 95),
    p99: percentile(s, 99),
  };
}
