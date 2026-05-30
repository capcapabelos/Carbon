// lib/ml/inference-log/aggregations.ts
//
// EH-3.3 — Read-side aggregations over `ml_inference_log`.
//
// What the UI consumes:
//   • Status-band breakdown   ─ 2xx / 4xx / 5xx donut
//   • Error-code histogram    ─ top N codes with counts
//   • Latency percentiles     ─ p50 / p95 / p99 + max + avg
//   • Total + windowed totals
//
// Implementation note:
//   The MVP aggregates in Node — we read up to `SAMPLE_CAP` rows in
//   the requested window, ordered newest-first, and fold them into
//   the summary in-memory. That's correct + fast for any window
//   carrying ≤ ~5_000 inferences. When a window exceeds the cap we
//   return the summary computed over the most recent SAMPLE_CAP rows
//   and set `approximate: true` so the UI surfaces an honest "sample"
//   label. EH-4 will swap this for a Postgres-side aggregation (RPC or
//   materialised view) once a real workspace hits that ceiling.

import type { SupabaseClient } from '@supabase/supabase-js';

import type { InferenceSourceType } from './types';


// ──────────────────────────────────────────────────────────────────
// Public types
// ──────────────────────────────────────────────────────────────────


export interface StatusBandBreakdown {
  '2xx': number;
  '3xx': number;
  '4xx': number;
  '5xx': number;
  /** Statuses we couldn't classify (e.g. 0). Should be 0 in practice. */
  other: number;
}


/** Sorted descending by count. */
export interface ErrorCodeBucket {
  code:  string;
  count: number;
}


export interface LatencyStats {
  count: number;
  /** All values in ms. NaN-safe — null when count === 0. */
  avg: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}


export interface InferenceSummary {
  total:        number;
  byStatusBand: StatusBandBreakdown;
  bySourceType: Record<InferenceSourceType, number>;
  topErrorCodes: ErrorCodeBucket[];
  latency:       LatencyStats;
  /** True when the window contained more than SAMPLE_CAP rows and the
   *  summary was computed on the most recent SAMPLE_CAP. */
  approximate:  boolean;
  /** ISO timestamp of the oldest row in the summary window we
   *  actually inspected. Useful for "data from <range>" copy. */
  oldestCalledAt: string | null;
  /** ISO timestamp of the newest row. */
  newestCalledAt: string | null;
}


export interface GetInferenceSummaryInput {
  modelId: string;
  alias?:  string;
  since?:  string;
  before?: string;
  /** Cap on how many error codes the histogram returns. Default 10. */
  topErrorCodes?: number;
}


/** Hard cap on rows scanned per aggregation call. Aligns with
 *  `LIST_INFERENCES_MAX_LIMIT` from the reader so the UI's pagination
 *  page sizes match the aggregator's sampling ceiling. */
export const SAMPLE_CAP = 5_000;


// ──────────────────────────────────────────────────────────────────
// Aggregator
// ──────────────────────────────────────────────────────────────────


interface MinimalRow {
  status_code:  number;
  error_code:   string | null;
  latency_ms:   number;
  source_type:  InferenceSourceType;
  called_at:    string;
}


const COLS = 'status_code, error_code, latency_ms, source_type, called_at';


export async function getInferenceSummary(
  db: SupabaseClient,
  input: GetInferenceSummaryInput,
): Promise<InferenceSummary> {
  const topN = Math.max(1, Math.min(50, Math.floor(input.topErrorCodes ?? 10)));

  // Pull at most SAMPLE_CAP + 1 so we can detect "hit the cap".
  let query = db
    .from('ml_inference_log')
    .select(COLS)
    .eq('model_id', input.modelId)
    .order('called_at', { ascending: false })
    .limit(SAMPLE_CAP + 1);

  if (input.alias)  query = query.eq('alias', input.alias);
  if (input.since)  query = query.gte('called_at', input.since);
  if (input.before) query = query.lt('called_at',  input.before);

  const { data, error } = await query.returns<MinimalRow[]>();
  if (error) {
    throw new Error(`[ml/inference-log] summary failed: ${error.message}`);
  }
  const rows = data ?? [];

  return summariseRows(rows, topN);
}


/** Pure summariser. Exposed so tests can pin the math without DB. */
export function summariseRows(rows: MinimalRow[], topN: number): InferenceSummary {
  const approximate = rows.length > SAMPLE_CAP;
  const used = approximate ? rows.slice(0, SAMPLE_CAP) : rows;

  const byStatusBand: StatusBandBreakdown = {
    '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0,
  };
  const bySourceType: Record<InferenceSourceType, number> = {
    external: 0, upload: 0,
  };
  const errorCodeCounts = new Map<string, number>();
  const latencies: number[] = [];

  let oldest: string | null = null;
  let newest: string | null = null;

  for (const r of used) {
    // Status band
    const band = statusBand(r.status_code);
    byStatusBand[band] += 1;

    // Source type
    if (r.source_type === 'external' || r.source_type === 'upload') {
      bySourceType[r.source_type] += 1;
    }

    // Error code histogram — only count when an error_code is present.
    if (r.error_code) {
      errorCodeCounts.set(r.error_code, (errorCodeCounts.get(r.error_code) ?? 0) + 1);
    }

    // Latency
    if (Number.isFinite(r.latency_ms) && r.latency_ms >= 0) {
      latencies.push(r.latency_ms);
    }

    // Range tracking — rows arrive newest-first so we update both
    // bounds defensively (oldest = min, newest = max).
    if (oldest === null || r.called_at < oldest) oldest = r.called_at;
    if (newest === null || r.called_at > newest) newest = r.called_at;
  }

  const topErrorCodes: ErrorCodeBucket[] = [...errorCodeCounts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, topN);

  return {
    total:          used.length,
    byStatusBand,
    bySourceType,
    topErrorCodes,
    latency:        computeLatencyStats(latencies),
    approximate,
    oldestCalledAt: oldest,
    newestCalledAt: newest,
  };
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function statusBand(status: number): keyof StatusBandBreakdown {
  if (status >= 200 && status < 300) return '2xx';
  if (status >= 300 && status < 400) return '3xx';
  if (status >= 400 && status < 500) return '4xx';
  if (status >= 500 && status < 600) return '5xx';
  return 'other';
}


/** Compute count + avg + percentiles. Mutates `values` (sorts in
 *  place) — fine since the array is local to the aggregator. */
function computeLatencyStats(values: number[]): LatencyStats {
  if (values.length === 0) {
    return { count: 0, avg: null, p50: null, p95: null, p99: null, max: null };
  }
  values.sort((a, b) => a - b);
  const count = values.length;
  let sum = 0;
  for (const v of values) sum += v;
  return {
    count,
    avg: sum / count,
    p50: percentile(values, 0.50),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
    max: values[count - 1]!,
  };
}


/** Linear-interpolation percentile (NIST/Excel-compatible). Input
 *  must be sorted ascending. */
function percentile(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  if (n === 1) return sorted[0]!;
  const rank = p * (n - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo]!;
  const frac = rank - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}
