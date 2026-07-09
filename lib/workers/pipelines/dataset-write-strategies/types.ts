// lib/workers/pipelines/dataset-write-strategies/types.ts
// ═══════════════════════════════════════════════════════════════════
// Shared interfaces for the dataset write-strategy family. Each
// strategy implements `apply(ctx)` against the same WriteContext
// shape — the strategy decides HOW the rows land (full snapshot,
// merge by PK, append only, …) while the materialiser around it
// keeps owning everything else (schema resolution, dataset creation
// / lookup, metadata bookkeeping).
//
// Phase A scope: every strategy delegates to the canonical
// `snapshot_replace` implementation so behavior matches the legacy
// TRUNCATE+INSERT path. Phase B replaces three of the four with
// their real semantics.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { DatasetOutputNodeSpec } from '../dataset-output-materialiser';

export interface WriteContext {
  /** PG client bound to the caller's transaction / SAVEPOINT. Strategies
   *  MUST NOT open their own transactions — every write lives inside
   *  the materialiser's atomic envelope. */
  client: PoolClient;
  /** The produced dataset id (already created or reused by the
   *  materialiser). All rows written by the strategy land here. */
  targetDatasetId: string;
  /** The upstream dataset id. Strategies that need to READ rows
   *  (e.g. to merge with previous) query `dataset_rows WHERE
   *  dataset_id = $sourceDatasetId`. */
  sourceDatasetId: string;
  /** The table the strategy must read the SOURCE from — resolved by the
   *  materialiser through the linchpin (`resolvePipelineSource`): `dataset_rows`
   *  (PG / delta) or a hydrated TEMP (a native source drained to this tx). The
   *  strategy uses `FROM ${sourceTable} WHERE dataset_id = $1` for its source scan
   *  so a native upstream reads its rows instead of a drained dataset_rows. The
   *  TARGET read (merge/append) stays `dataset_rows` for now (Tier B → facade). */
  sourceTable: string;
  /** User-picked primary key columns (output-side names — post-rename).
   *  Empty for modes that don't need PKs (`default`, `append_always`).
   *  For `snapshot_replace` / `append_new` the materialiser validates
   *  these against the projected schema before invoking the strategy. */
  primaryKeys: string[];
  /** Transaction id stamped on each newly-written row. Stable per
   *  strategy invocation so a single deploy lands as one logical
   *  txn even if the strategy issues multiple statements. */
  transactionId: string;
  /** Upstream schema BEFORE user edits — used by strategies to build
   *  the JSONB → typed-columns CTE projection. */
  upstreamSchema: SchemaColumn[];
  /** Output schema AFTER user edits (rename + type override + exclude
   *  + added cols). Names match what the projection produces; types
   *  match what the SQL casts to. Strategies use it to look up the
   *  type of each PK column when building the `(data->>'pk')::T`
   *  extraction tuple — the SchemaColumn lookup is cheap and removes
   *  any guesswork about how the PK should be cast. */
  outputSchema: SchemaColumn[];
  /** Full output spec with user edits (excludedColumns / columnNames
   *  / typeOverrides / addedColumns). Strategies pass it through to
   *  the projection-sql helpers to compute the final SELECT. */
  output: DatasetOutputNodeSpec;
  /** Incremental computation: when set, the strategy narrows its SOURCE
   *  read (`dataset_rows WHERE dataset_id = $1`) to only the delta —
   *  rows whose transaction committed in `(low, high]`. Both are the
   *  actual timestamp VALUES; each strategy appends them to its own
   *  param array (always at $4/$5 — every strategy shares the
   *  [source, target, txn] prefix) and AND-s the predicate onto the
   *  source scan only (never the previous-output read). Absent → full
   *  snapshot scan (the legacy path, byte-identical SQL). */
  sourceDelta?: { low: string; high: string };
}

export interface WriteResult {
  /** Rows the strategy committed to the target during this invocation.
   *  For snapshot_replace this is the FULL output size (merge result).
   *  For append modes it's the count of newly-inserted rows. */
  rowsWritten: number;
  /** Rows the strategy intentionally dropped. `append_new` reports
   *  the PK-collision count here; others always 0. */
  rowsSkipped: number;
  /** Rows from the previous output that the strategy preserved
   *  alongside the new write. `snapshot_replace` reports the count
   *  of non-conflicting previous rows; `append_*` modes always 0
   *  (they keep previous wholesale, not "preserved" in this sense). */
  rowsPreserved: number;
}

export interface WriteStrategy {
  apply(ctx: WriteContext): Promise<WriteResult>;
  /**
   * 2d.2 (replace-first): the strategy's compute as a SELECT that yields one
   * `data jsonb` column per output row — its `__source__ → __final__` projection
   * (respecting the strategy's dedup semantics) WITHOUT the `INSERT` / `row_index`
   * envelope and WITHOUT any target read. Fed to `writeOutputToTrident` →
   * `facade.write({replace})` when the produced dataset is flipped to
   * `iceberg_native` AND the target is empty (first deploy). Only replace-safe
   * strategies implement it; merge / anti-join strategies (`append_new`) and
   * re-deploys with prior rows are Tier B (2d.3) and omit it → the materialiser
   * fails loud. Delta is never native here (full-rebuild-first).
   */
  computeReplaceSql?(ctx: WriteContext): { sql: string; params: unknown[] };
  /**
   * 2d.3 (Tier B): the Iceberg write-mode to use when the produced dataset is
   * native AND already holds a succeeded snapshot (a RE-DEPLOY). ml-runner
   * merges server-side, so no target read in Node:
   *   'upsert' — merge by PK (snapshot_replace / default preservante: update
   *              matched + insert new + KEEP the rest). Needs a primary key.
   *   'append' — append rows (append_always: the log only grows).
   * Absent → the strategy has no native re-deploy semantics yet (append_new =
   * anti-join by existing PK, needs a target-PK read) → the materialiser stays
   * fail-loud. On a FIRST deploy (empty target) every strategy uses 'replace'.
   */
  nativeReplayMode?: 'upsert' | 'append';
  /**
   * 2d.3 B3: when true, a native re-deploy must ANTI-JOIN the compute against the
   * target's existing PKs (read via the facade) and then `append` only the rows
   * whose PK isn't already present — `append_new`. The materialiser reads the
   * target PKs through the door and filters the batch before the write. A FIRST
   * deploy (empty target) skips the anti-join (every row is new → replace).
   * Mutually exclusive with `nativeReplayMode`; requires a primary key.
   */
  nativeAppendNew?: boolean;
}
