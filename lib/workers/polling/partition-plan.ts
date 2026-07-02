// lib/workers/polling/partition-plan.ts
//
// Fase 5 — fan-out partition planning. Pure, dependency-free math (kept out of
// base-polling-worker.ts so it can be unit-tested without importing the whole worker
// stack: bullmq, redis, DatasetWriter, …).
//
// A large table's full_sync is split into N disjoint ranges over a numeric cursor
// (typically the integer PK) so N workers can read + stage their slice in parallel.
// Each partition also gets a RESERVED __row_index base so its Parquet files carry a
// monotonic, non-overlapping footer range — Karma's keyset read pruning depends on
// disjoint per-file __row_index min/max, and the keyset is gap-tolerant (Fase 2), so a
// huge stride between partitions (with gaps in between) is fine.

/**
 * Reserved __row_index stride between partitions. Partition i stamps its rows starting
 * at `i * STRIDE`, so as long as one partition holds fewer than STRIDE rows the ranges
 * never overlap. 2^40 (~1.1e12) dwarfs any realistic partition (a 500M-row table split
 * into N gives ≪ 2^40 rows each) while leaving ~2^24 (16.7M) partitions of headroom in
 * the signed 64-bit __row_index space. The coordinator adds the table's start offset
 * (0 for a fresh replace) on top of these bases.
 */
export const PARTITION_ROW_INDEX_STRIDE = 2 ** 40;

export interface PartitionRange {
  /** 0-based partition ordinal. */
  index: number;
  /** The cursor column the range is over (numeric PK). */
  cursorColumn: string;
  /** Inclusive lower bound; null = unbounded (the first partition, catches rows < min). */
  lo: number | null;
  /** Exclusive upper bound; null = unbounded (the last partition, catches rows ≥ max). */
  hi: number | null;
  /** Reserved base __row_index for this partition (index * stride). */
  rowIndexBase: number;
}

export interface PartitionPlan {
  cursorColumn: string;
  /** Only numeric range partitioning for now; timestamp partitioning is a follow-up. */
  strategy: 'sequence';
  partitions: PartitionRange[];
}

/**
 * Split the closed integer interval [lo, hi] into up to `targetPartitions` disjoint,
 * contiguous, half-open ranges [start, next). The first range is unbounded-low and the
 * last is unbounded-high so the plan still covers rows that arrive outside [min, max]
 * during the sync. Returns null when partitioning is pointless or impossible (bad bounds,
 * fewer than 2 resulting partitions, target ≤ 1).
 *
 * Ranges are uniform by value (min/max ÷ N). That's optimal for a dense auto-increment
 * PK (the common case) and merely unbalanced — never incorrect — when the PK has gaps.
 * Balanced-by-count planning (percentiles) is a later refinement.
 *
 * NB numeric precision: `lo`/`hi` come in as JS numbers, so a PK beyond 2^53 would lose
 * precision. Realistic row counts keep the PK well under that; BigInt-safe planning is a
 * follow-up if a source ever exceeds it.
 */
export function planNumericPartitions(
  cursorColumn: string,
  lo: number,
  hi: number,
  targetPartitions: number,
  stride: number = PARTITION_ROW_INDEX_STRIDE,
): PartitionRange[] | null {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return null;
  const target = Math.floor(targetPartitions);
  if (target <= 1) return null;

  const span = hi - lo + 1; // inclusive count of the value interval
  const n = Math.max(1, Math.min(target, span));
  if (n <= 1) return null;

  const step = Math.ceil(span / n);
  const starts: number[] = [];
  for (let b = lo; b <= hi; b += step) starts.push(b);
  if (starts.length <= 1) return null; // degenerate → let the caller fall back to sequential

  return starts.map((start, i) => ({
    index: i,
    cursorColumn,
    lo: i === 0 ? null : start,
    hi: i === starts.length - 1 ? null : starts[i + 1],
    rowIndexBase: i * stride,
  }));
}
