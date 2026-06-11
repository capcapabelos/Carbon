// lib/pipelines/incremental.ts
// ═══════════════════════════════════════════════════════════════════
// Delta-execution core. Turns a resolved read mode + a watermark into
// (a) the build strategy a materialiser should run and (b) the SQL
// fragment that narrows a source read to only the NEW rows.
//
// The elegance is that this is THIN: the heavy lifting already exists in
// the base —
//   • `dataset_rows.transaction_id`        per-row provenance
//   • `dataset_transactions_all` (view)    committed_at per transaction
//   • output write strategies (append_*)   the append side
//   • readMode.ts (propagation + gate)     decides WHERE delta is valid
// …so the only new business logic is "delta = a windowed WHERE clause"
// and "watermark = the window's upper bound".
//
// Watermark window: a build reads transactions committed in
// `(low, high]` where `low` = the watermark left by the previous build
// (the produced dataset's `source_watermark`) and `high` = the build's
// start time. Bounding by `high = buildStart` makes the read race-safe:
// transactions that commit WHILE the build runs are picked up by the
// NEXT build, never half-read by this one. After success the new
// watermark is `high`.
//
//   • snapshot   → truncate output, full rebuild, stamp SNAPSHOT, wm=high
//   • incremental→ append only the (low, high] delta, stamp APPEND, wm=high
//   • first incremental build (low = null) → delta is "everything up to
//     high" = a full append into the empty output, then deltas after.
// ═══════════════════════════════════════════════════════════════════

import type { ReadMode } from './readMode';

/** Lower bound of the delta window when an output has never been built
 *  incrementally. Reads "everything committed so far" on the first run. */
export const EPOCH_WATERMARK = '-infinity';

export type BuildStrategy = 'snapshot' | 'append-delta';

export interface ArtifactBuildPlan {
  strategy: BuildStrategy;
  /** Whether to clear the output's existing rows before writing.
   *  snapshot replaces; append-delta keeps + appends. */
  truncate: boolean;
  /** `dataset_transactions.type` to stamp on the write this build
   *  produces — so downstream can in turn read it as a delta. */
  outputTxnType: 'SNAPSHOT' | 'APPEND';
}

/**
 * Decide how to materialise an artifact from its EFFECTIVE read mode
 * (already resolved by readMode.ts: propagation ∩ substrate gate).
 */
export function planArtifactBuild(effective: ReadMode): ArtifactBuildPlan {
  return effective === 'incremental'
    ? { strategy: 'append-delta', truncate: false, outputTxnType: 'APPEND' }
    : { strategy: 'snapshot', truncate: true, outputTxnType: 'SNAPSHOT' };
}

/**
 * SQL predicate restricting a `dataset_rows` scan to the delta window —
 * rows whose transaction committed in `(low, high]`. Writer-agnostic:
 * it resolves `committed_at` through the unified `dataset_transactions_all`
 * view, so it doesn't matter whether the rows came from the polling
 * writer, the SDK, or a prior pipeline build.
 *
 * All three arguments are SQL PARAMETER PLACEHOLDERS (e.g. '$1', '$4'),
 * never interpolated values — the caller binds the real dataset id +
 * watermark bounds. Returned fragment is meant to be AND-ed onto an
 * existing `WHERE dataset_id = <datasetParam>`.
 */
export function deltaPredicate(
  datasetParam: string,
  lowParam: string,
  highParam: string,
): string {
  return (
    `transaction_id IN (\n` +
    `    SELECT transaction_id FROM dataset_transactions_all\n` +
    `     WHERE dataset_id = ${datasetParam}\n` +
    `       AND committed_at > ${lowParam}\n` +
    `       AND committed_at <= ${highParam}\n` +
    `  )`
  );
}

/** Normalise a possibly-null stored watermark to the value the delta
 *  window's lower bound should bind. Null / missing → EPOCH (first
 *  incremental build reads everything up to `high`). */
export function watermarkLowerBound(stored: string | null | undefined): string {
  return stored ?? EPOCH_WATERMARK;
}

/**
 * Build-time gate: may this delta window be APPENDED, or must the build
 * fall back to a full snapshot rebuild?
 *
 * Delta-append is correct ONLY when every committed transaction in the
 * window grew the source (APPEND / additive UPDATE). A single SNAPSHOT
 * (full rewrite) in the window means the source was REPLACED, not grown
 * — appending its rows on top of the existing output would duplicate /
 * skew it, so the build must truncate + rebuild instead.
 *
 * An EMPTY window passes (nothing new since the last build → the
 * incremental build appends nothing, a correct no-op).
 *
 * NOTE: distinct from `resolveEffectiveReadMode` (readMode.ts), which
 * answers "is this input append-driven AT ALL" (some-APPEND) for
 * surfacing. This is the stricter per-build correctness gate (no-SNAPSHOT).
 */
export function windowAllowsDelta(windowTxnKinds: readonly string[]): boolean {
  return windowTxnKinds.every((k) => k === 'APPEND' || k === 'UPDATE');
}
