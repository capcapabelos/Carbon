// lib/workers/pipelines/dataset-write-strategies/types.ts
// ═══════════════════════════════════════════════════════════════════
// Shared interfaces for the dataset write-strategy family. Each
// strategy COMPOSES the SQL that computes its output rows — the
// strategy decides WHAT lands (full snapshot, merge by PK, append
// only, …) while the materialiser around it owns everything else
// (schema resolution, dataset creation / lookup, the write itself,
// metadata bookkeeping).
//
// D·5 · una estrategia ya NO habla con la base. Mientras existió el plano
// de datos de Postgres, el contexto llevaba un `PoolClient` —la estrategia
// EJECUTABA su sentencia— más el `targetDatasetId` y el `transactionId`
// con que estampaba cada fila. Los tres se han ido con el plano: el
// destino ya no es una fila de `dataset_rows` que haya que direccionar y
// sellar, es un snapshot que escribe la puerta. Lo que queda aquí es lo
// único que la estrategia siempre supo de verdad: cómo se LEE la fuente y
// cómo se PROYECTA el resultado.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { DatasetOutputNodeSpec } from '../dataset-output-materialiser';

export interface WriteContext {
  /** The upstream dataset id — bound as `$1` of the composed compute. */
  sourceDatasetId: string;
  /** The table the strategy must read the SOURCE from — resolved by the
   *  materialiser through the linchpin (`resolvePipelineSource`), which
   *  hydrates the source into a TEMP of shape `(dataset_id, row_index, data)`
   *  living only for this transaction. The strategy scans it with
   *  `FROM ${sourceTable} WHERE dataset_id = $1`. */
  sourceTable: string;
  /** User-picked primary key columns (output-side names — post-rename).
   *  Empty for modes that don't need PKs (`default`, `append_always`).
   *  For `snapshot_replace` / `append_new` the materialiser validates
   *  these against the projected schema before invoking the strategy. */
  primaryKeys: string[];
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
   *  scan to the delta — rows whose transaction committed in `(low, high]`.
   *  Both are the actual timestamp VALUES; the strategy appends them to its
   *  own param array (at $2/$3 — every compute shares the `[source]` prefix)
   *  and AND-s the predicate onto the source scan. Absent → full snapshot
   *  scan. */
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
  /**
   * The strategy's compute, as a SELECT that yields one `data jsonb` column per
   * output row — its `__source__ → __final__` projection (respecting the
   * strategy's dedup semantics) WITHOUT any `INSERT` / `row_index` envelope and
   * WITHOUT any target read. Fed to `writeOutputToTrident` → `facade.write()`.
   *
   * D·5 · esto es AHORA todo lo que una estrategia aporta al write. Hasta la
   * demolición del plano PG el interface tenía también un `apply(ctx)` que emitía
   * la sentencia entera —leer el target, deduplicar, borrar, insertar con su
   * `row_index`— contra `dataset_rows`. Ese brazo era inalcanzable desde D·2 (el
   * puerto `pipeline.output` declara `iceberg_native`, y desde entonces el
   * substrato lo decide la capacidad, no un flag) y se ha ido con el plano. Lo
   * que la sentencia hacía ADEMÁS del cómputo —preservar, acumular, anti-join—
   * no se ha perdido: vive en `nativeReplayMode` / `nativeAppendNew`, abajo.
   *
   * Una estrategia sin cómputo hace fallar al materialiser en voz alta.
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
