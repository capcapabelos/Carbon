// lib/workers/polling/partition-plan.ts
//
// Fase 5 — fan-out partition planning. Pure, dependency-free math (kept out of
// base-polling-worker.ts so it can be unit-tested without importing the whole worker
// stack: bullmq, redis, DatasetWriter, …).
//
// A large table's full_sync is split into N disjoint ranges over a numeric cursor
// (typically the integer PK) so N workers can read + stage their slice in parallel.
//
// P·3 · Cada partición llevaba además un `rowIndexBase` RESERVADO —un rango disjunto de
// 2**40 valores— para que `__row_index` quedara monótono entre escritores concurrentes.
// Eso no era una propiedad de Iceberg: era una secuencia de Postgres reimplementada a
// mano sobre un object store, y lo único que compraba era el pruning keyset por min/max
// de fichero. P·1 retiró el keyset, así que la reserva dejó de comprar nada y se fue.
// El plan es ahora lo que dice ser: un reparto del CURSOR, y nada más.
// Ver docs/architecture/legacy-plane-removal.md §P·3.

export interface PartitionRange {
  /** 0-based partition ordinal. */
  index: number;
  /** The cursor column the range is over (numeric PK). */
  cursorColumn: string;
  /** Inclusive lower bound; null = unbounded (the first partition, catches rows < min). */
  lo: number | null;
  /** Exclusive upper bound; null = unbounded (the last partition, catches rows ≥ max). */
  hi: number | null;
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
  }));
}
