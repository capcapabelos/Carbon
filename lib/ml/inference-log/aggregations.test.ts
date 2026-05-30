// lib/ml/inference-log/aggregations.test.ts
//
// Pure-math contract for the inference-log summariser:
//   • statusBand routing (2xx/3xx/4xx/5xx/other)
//   • errorCode histogram (only non-null codes, top-N truncation, sort desc)
//   • sourceType counters
//   • latency stats (count, avg, p50, p95, p99, max) on toy + edge inputs
//   • approximate flag flips when SAMPLE_CAP is exceeded
//   • oldest/newest range tracking
//   • Empty input returns the canonical zero-summary

import { describe, expect, it } from 'vitest';

import {
  SAMPLE_CAP,
  summariseRows,
} from './aggregations';
import type { InferenceSourceType } from './types';


interface Row {
  status_code: number;
  error_code:  string | null;
  latency_ms:  number;
  source_type: InferenceSourceType;
  called_at:   string;
}


function row(over: Partial<Row> = {}): Row {
  return {
    status_code: 200,
    error_code:  null,
    latency_ms:  42,
    source_type: 'external',
    called_at:   '2026-05-29T10:00:00Z',
    ...over,
  };
}


// ──────────────────────────────────────────────────────────────────
// Empty / minimal
// ──────────────────────────────────────────────────────────────────


describe('summariseRows — empty input', () => {
  it('returns the canonical zero-summary', () => {
    const s = summariseRows([], 10);
    expect(s).toEqual({
      total: 0,
      byStatusBand: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 },
      bySourceType: { external: 0, upload: 0 },
      topErrorCodes: [],
      latency: { count: 0, avg: null, p50: null, p95: null, p99: null, max: null },
      approximate: false,
      oldestCalledAt: null,
      newestCalledAt: null,
    });
  });
});


// ──────────────────────────────────────────────────────────────────
// Status band
// ──────────────────────────────────────────────────────────────────


describe('summariseRows — status bands', () => {
  it('routes each status to the right band', () => {
    const s = summariseRows([
      row({ status_code: 200 }),
      row({ status_code: 201 }),
      row({ status_code: 304 }),
      row({ status_code: 400 }),
      row({ status_code: 404 }),
      row({ status_code: 500 }),
      row({ status_code: 502 }),
      row({ status_code: 0   }),
    ], 10);
    expect(s.byStatusBand).toEqual({
      '2xx': 2, '3xx': 1, '4xx': 2, '5xx': 2, other: 1,
    });
    expect(s.total).toBe(8);
  });
});


// ──────────────────────────────────────────────────────────────────
// Source type
// ──────────────────────────────────────────────────────────────────


describe('summariseRows — source type', () => {
  it('counts external vs upload', () => {
    const s = summariseRows([
      row({ source_type: 'external' }),
      row({ source_type: 'external' }),
      row({ source_type: 'upload'   }),
    ], 10);
    expect(s.bySourceType).toEqual({ external: 2, upload: 1 });
  });
});


// ──────────────────────────────────────────────────────────────────
// Error code histogram
// ──────────────────────────────────────────────────────────────────


describe('summariseRows — error codes', () => {
  it('only counts rows with a non-null error_code', () => {
    const s = summariseRows([
      row({ error_code: null }),
      row({ error_code: null }),
      row({ error_code: 'EXTERNAL_TIMEOUT' }),
    ], 10);
    expect(s.topErrorCodes).toEqual([{ code: 'EXTERNAL_TIMEOUT', count: 1 }]);
  });

  it('sorts the histogram descending by count', () => {
    const s = summariseRows([
      row({ error_code: 'RUNNER_TIMEOUT' }),
      row({ error_code: 'EXTERNAL_TIMEOUT' }),
      row({ error_code: 'EXTERNAL_TIMEOUT' }),
      row({ error_code: 'EXTERNAL_TIMEOUT' }),
      row({ error_code: 'RUNNER_TIMEOUT' }),
    ], 10);
    expect(s.topErrorCodes).toEqual([
      { code: 'EXTERNAL_TIMEOUT', count: 3 },
      { code: 'RUNNER_TIMEOUT',   count: 2 },
    ]);
  });

  it('truncates to topN', () => {
    const rows = [
      ...Array.from({ length: 5 }, () => row({ error_code: 'CODE_A' })),
      ...Array.from({ length: 4 }, () => row({ error_code: 'CODE_B' })),
      ...Array.from({ length: 3 }, () => row({ error_code: 'CODE_C' })),
      ...Array.from({ length: 2 }, () => row({ error_code: 'CODE_D' })),
    ];
    const s = summariseRows(rows, /*topN*/ 2);
    expect(s.topErrorCodes).toEqual([
      { code: 'CODE_A', count: 5 },
      { code: 'CODE_B', count: 4 },
    ]);
  });
});


// ──────────────────────────────────────────────────────────────────
// Latency stats
// ──────────────────────────────────────────────────────────────────


describe('summariseRows — latency stats', () => {
  it('computes count, avg, p50/p95/p99, max on a known dataset', () => {
    // 100 ascending values [1, 2, ..., 100] — known percentiles.
    const rows = Array.from({ length: 100 }, (_, i) =>
      row({ latency_ms: i + 1 }),
    );
    const s = summariseRows(rows, 10);
    expect(s.latency.count).toBe(100);
    expect(s.latency.avg).toBeCloseTo(50.5, 5);
    expect(s.latency.p50).toBeCloseTo(50.5, 5);   // linear interpolation
    expect(s.latency.p95).toBeCloseTo(95.05, 2);
    expect(s.latency.p99).toBeCloseTo(99.01, 2);
    expect(s.latency.max).toBe(100);
  });

  it('handles a single-row dataset', () => {
    const s = summariseRows([row({ latency_ms: 42 })], 10);
    expect(s.latency).toMatchObject({ count: 1, avg: 42, p50: 42, p95: 42, p99: 42, max: 42 });
  });

  it('drops negative / non-finite latencies (defensive)', () => {
    const s = summariseRows([
      row({ latency_ms: 10 }),
      row({ latency_ms: -1 }),
      row({ latency_ms: NaN }),
      row({ latency_ms: Infinity }),
      row({ latency_ms: 30 }),
    ], 10);
    expect(s.latency.count).toBe(2);
    expect(s.latency.avg).toBe(20);
  });
});


// ──────────────────────────────────────────────────────────────────
// Approximate flag
// ──────────────────────────────────────────────────────────────────


describe('summariseRows — approximate flag', () => {
  it('is false when row count ≤ SAMPLE_CAP', () => {
    const rows = Array.from({ length: SAMPLE_CAP }, () => row());
    expect(summariseRows(rows, 10).approximate).toBe(false);
  });

  it('is true when row count > SAMPLE_CAP', () => {
    const rows = Array.from({ length: SAMPLE_CAP + 1 }, () => row());
    expect(summariseRows(rows, 10).approximate).toBe(true);
  });

  it('limits the summary to the most recent SAMPLE_CAP rows when approximating', () => {
    // Caller-provided rows are already newest-first by contract.
    // Tag rows so we can verify which ones were used.
    const rows = Array.from({ length: SAMPLE_CAP + 5 }, (_, i) =>
      row({
        error_code: `IDX_${i}`,
        called_at:  `2026-05-29T${String(i).padStart(2, '0')}:00:00Z`,
      }),
    );
    const s = summariseRows(rows, /*topN*/ SAMPLE_CAP + 5);
    expect(s.total).toBe(SAMPLE_CAP);
    // The last 5 rows (oldest) should NOT appear in the histogram.
    const codes = new Set(s.topErrorCodes.map((b) => b.code));
    expect(codes.has(`IDX_${SAMPLE_CAP}`)).toBe(false);
    expect(codes.has(`IDX_${SAMPLE_CAP + 4}`)).toBe(false);
  });
});


// ──────────────────────────────────────────────────────────────────
// Range tracking
// ──────────────────────────────────────────────────────────────────


describe('summariseRows — range tracking', () => {
  it('reports oldest + newest called_at over the inspected rows', () => {
    const s = summariseRows([
      row({ called_at: '2026-05-29T10:00:00Z' }),
      row({ called_at: '2026-05-29T05:00:00Z' }),
      row({ called_at: '2026-05-29T15:00:00Z' }),
    ], 10);
    expect(s.oldestCalledAt).toBe('2026-05-29T05:00:00Z');
    expect(s.newestCalledAt).toBe('2026-05-29T15:00:00Z');
  });
});
