// lib/workers/pipelines/dataset-output-materialiser.ts
// ═══════════════════════════════════════════════════════════════════
// Materialise a `pipeline_output` node of kind='dataset'.
//
// Reads the user's edits (typeOverrides / excludedColumns / columnNames
// / addedColumns) off the canvas spec, resolves the effective upstream
// schema, computes the produced schema, creates (first deploy) or
// truncates-and-reuses (re-deploy) the produced dataset, and runs the
// INSERT-SELECT through a JSONB projection CTE.
//
// Mirrors the Phase A/B pattern from `lib/pipelines/transformPaths.ts`
// — same dataset_rows shape, same CTE strategy, same create-once /
// reuse contract so downstream consumers never see reference rot.
//
// The materialise lives inside a SAVEPOINT supplied by the caller; on
// throw, the caller rolls back the savepoint (preserving the output
// dataset row but reverting its rows) and stamps the deployed_pipelines
// row as failed.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { workerLogger } from '@/lib/logger';
import {
  resolveWriteMode,
  writeModeRequiresPrimaryKeys,
  type WriteMode,
} from '@/lib/pipelines/writeMode';
import type { ReadMode } from '@/lib/pipelines/readMode';
import { watermarkLowerBound, windowAllowsDelta, nativeWritesInWindowSql } from '@/lib/pipelines/incremental';
import { resolveStrategy } from './dataset-write-strategies';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { writeOutputToTrident, buildAppendNewFilter } from '@/lib/pipelines/native-output-write';
import { lockDatasetForWrite } from '@/lib/pipelines/dataset-build-lock';
import { resolvePipelineSource } from '@/lib/pipelines/source-resolver';
import { mergeUpstreamProvenance } from '@/lib/compute/junction';
import { icebergFreshness } from '@/lib/lakehouse/freshness';
import type { WriteMode as NativeWriteMode, Row } from '@/lib/compute/contract';
import { tierOrNull, inheritedTier, type DatasetTier } from '@/lib/datasets/tier';
import type { WriteResult, WriteContext } from './dataset-write-strategies/types';
import { validatePkColumns } from './dataset-write-strategies/pk-validation';
import { WriteModeConfigError } from './dataset-write-strategies/errors';
import { assertWorkspaceMatch } from './workspace-guards';
import { reconcileDatasetSchema } from './schema-reconcile';
import { runExpectations } from './expectations';
import type { ExpectationWarning } from './expectations';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';

export interface DatasetOutputNodeSpec {
  outputId: string;
  name: string;
  sourceDatasetId: string;
  typeOverrides?: Record<string, string>;
  excludedColumns?: string[];
  columnNames?: Record<string, string>;
  addedColumns?: Array<{ name: string; type: string }>;
  /** Set on re-deploys — the dataset row produced by the prior run.
   *  When present + still resolvable, it's truncated and re-filled;
   *  when null / missing, a fresh row is created. */
  producedDatasetId?: string | null;
  /** How the strategy commits rows on top of the previous build.
   *  See `lib/pipelines/writeMode.ts`. Unset / unknown values land
   *  as `'default'` via `resolveWriteMode` so legacy specs keep
   *  working without migration. */
  writeMode?: WriteMode;
  /** Upstream column names that act as the primary key for write
   *  modes that need one (`snapshot_replace`, `append_new`).
   *  Ignored by `default` / `append_always`. Order matters — the
   *  Phase B SQL uses it to emit deterministic ON CONFLICT clauses. */
  writeModePrimaryKeys?: string[];
  /** Build-time data expectations on this output. Evaluated against
   *  the produced rows after the write; a failed 'fail'-behavior
   *  expectation throws (rolling the output back). Empty / missing →
   *  no checks. See `lib/pipelines/dataExpectations.ts`. */
  expectations?: DataExpectation[];
  /** Chosen Warehouse destination schema (catalog.schema coordinate) this
   *  output lands under → stamped on `datasets.schema_id`. Null / missing →
   *  the `datasets_derive_schema` trigger assigns the workspace's main.default. */
  warehouseSchemaId?: string | null;
}

export interface MaterialiseDatasetOutputInput {
  client: PoolClient;
  workspaceId: string;
  /** Pipeline's project_id. Used as the produced dataset's
   *  `project_id` whenever the user explicitly assigned an output
   *  location (custom folder or project root) — the picked folder
   *  lives in the pipeline's project, so the dataset must land in
   *  the same project to be discoverable in the Files tab. */
  pipelineProjectId: string;
  deployedBy: string;
  output: DatasetOutputNodeSpec;
  /** Override for the produced dataset's project_files.parent_id.
   *    `undefined` → no override; use the source dataset's parent
   *                  folder (current default — outputs land next to
   *                  the dataset they were derived from, in the
   *                  source's project).
   *    `null`      → place outputs at the pipeline's project root.
   *    `<uuid>`    → use that folder as the parent. The caller is
   *                  expected to have already verified the folder
   *                  exists + belongs to the pipeline's project. */
  outputParentId?: string | null;
  /** Propagated computation mode for this output (from the canvas via
   *  the deploy worker's `propagateReadModes`). 'incremental' narrows
   *  the SOURCE read to the delta window; the per-build gate downgrades
   *  to a full read when the source's new transactions aren't append-
   *  only. Defaults to snapshot (the safe, legacy path). */
  readMode?: ReadMode;
}

export interface MaterialiseDatasetOutputResult {
  producedDatasetId: string;
  outputSchema: SchemaColumn[];
  /** Equal to `writeResult.rowsWritten`; kept for backwards-compat
   *  with the deploy worker's existing `rowCount` field. New callers
   *  should prefer `writeResult` for the full breakdown. */
  rowCount: number;
  /** Mode that ran + counts of rows written, skipped (PK-collision
   *  drops for `append_new`, intra-source dedup for `snapshot_replace`)
   *  and preserved (previous target rows the strategy kept). Surfaced
   *  for logging + future SSE telemetry. */
  writeResult: WriteResult;
  /** Resolved write mode the strategy executed. May differ from
   *  `output.writeMode` if the spec carried a legacy / unknown value
   *  that `resolveWriteMode` collapsed to `'default'`. */
  effectiveWriteMode: WriteMode;
  /** 'warn'-behavior data expectations that failed this build. The
   *  build still succeeded (warn ≠ fail), but the deploy task surfaces
   *  these as caution chips. Empty when all expectations held. */
  expectationWarnings: ExpectationWarning[];
}

interface DatasetRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  schema: SchemaColumn[] | null;
  tier: string | null;
}

interface TransformPathOwnerRow {
  output_schema: SchemaColumn[] | null;
}


// ──────────────────────────────────────────────────────────────────
// Public entry point
// ──────────────────────────────────────────────────────────────────

export async function materialiseDatasetOutput(
  input: MaterialiseDatasetOutputInput,
): Promise<MaterialiseDatasetOutputResult> {
  const { client, workspaceId, pipelineProjectId, deployedBy, output, outputParentId } = input;

  if (!output.sourceDatasetId) {
    throw new Error(`Output "${output.name}": no source dataset wired`);
  }

  // 1. Load the source dataset row. The loader filters by
  //    `workspace_id` at SELECT time (defense-in-depth layer 1 —
  //    a cross-workspace source id surfaces as `null` here without
  //    ever leaving the DB). `assertWorkspaceMatch` below is the
  //    redundant belt — fires loudly if the SELECT filter is ever
  //    refactored away by mistake.
  const sourceDataset = await loadSourceDataset(
    client, output.sourceDatasetId, workspaceId,
  );
  if (!sourceDataset) {
    throw new Error(
      `Output "${output.name}": source dataset not found (or not in this workspace)`,
    );
  }
  assertWorkspaceMatch(
    sourceDataset.workspace_id,
    workspaceId,
    'source dataset',
    output.name,
  );

  // 2. Resolve the effective upstream schema. Mirrors the rule used by
  //    /api/datasets/<id>/effective-schema: prefer transform_paths.
  //    output_schema (artifact output, set atomically with compile),
  //    fallback to datasets.schema (raw or pre-apply artifact).
  const upstreamSchema = await resolveUpstreamSchema(
    client, output.sourceDatasetId, sourceDataset.schema ?? [],
  );
  if (upstreamSchema.length === 0) {
    throw new Error(`Output "${output.name}": upstream dataset has no schema`);
  }

  // 3. Apply the user's edits → produced output schema.
  const projectedSchema = applySchemaEdits(upstreamSchema, output);
  if (projectedSchema.length === 0) {
    throw new Error(`Output "${output.name}": all columns excluded — nothing to materialise`);
  }

  // 3b. Resolve the write mode + the EFFECTIVE primary key up-front, and
  //     unify the produced dataset's PK marker with it. This is the SSOT
  //     reconciliation: the dataset's `isPrimaryKey` and the build's
  //     merge key become one thing.
  //       · The merge key is the user's pick (writeModePrimaryKeys) when
  //         set, else falls back to the upstream-forwarded PK columns —
  //         so the dataset's canonical PK IS the default merge key and
  //         the user never has to re-pick what ingest already detected.
  //       · For PK-requiring modes we validate the key exists in the
  //         projection (fail-fast, pre-write) and stamp it onto the
  //         produced schema, clearing any drifted upstream flag.
  //       · Non-PK modes (default / append_always) keep the upstream-
  //         forwarded flags — the marker still rides through, there's
  //         just no merge key to reconcile against.
  const effectiveWriteMode = resolveWriteMode(output.writeMode);
  const requiresPrimaryKeys = writeModeRequiresPrimaryKeys(effectiveWriteMode);
  const upstreamPrimaryKeys = projectedSchema.filter((c) => c.isPrimaryKey).map((c) => c.name);
  const primaryKeys = resolveEffectivePrimaryKeys(
    output.writeModePrimaryKeys ?? [],
    upstreamPrimaryKeys,
    requiresPrimaryKeys,
  );
  if (requiresPrimaryKeys) {
    validatePkColumns(primaryKeys, projectedSchema, output.name);
  }
  const outputSchema = requiresPrimaryKeys && primaryKeys.length > 0
    ? reconcileOutputPrimaryKey(projectedSchema, primaryKeys)
    : projectedSchema;

  // 4. Resolve or create the output dataset. Re-deploys reuse the same
  //    id so downstream consumers (other pipelines, dashboards) keep
  //    their references intact across builds.
  let producedDatasetId = output.producedDatasetId ?? null;
  if (producedDatasetId) {
    const stillThere = await datasetExists(client, producedDatasetId, workspaceId);
    if (!stillThere) producedDatasetId = null;
  }
  if (!producedDatasetId) {
    // A NEW output dataset MUST declare where it lives in the Warehouse. No
    // location set → fail the build for THIS output (tracked as a config-tier
    // error the deploy panel surfaces with a "Select location" CTA) instead of
    // silently defaulting to main.default. Re-deploys reuse the existing
    // dataset's schema_id, so they never hit this path.
    if (!output.warehouseSchemaId) {
      throw new WriteModeConfigError(
        'missing_warehouse_location',
        `Output "${output.name}": no Warehouse location set. Open "Select location" and choose a catalog and schema where this dataset should live before deploying.`,
      );
    }
    producedDatasetId = await createOutputDataset(
      client, workspaceId, pipelineProjectId, sourceDataset, output, outputSchema, deployedBy,
      outputParentId,
    );
  } else if (outputParentId !== undefined) {
    // Re-deploy with an explicit folder choice: align the existing
    // dataset's project_files row to the current `outputParentId`
    // AND to the pipeline's project. Without the project_id sync,
    // a row created during the legacy "default = source parent"
    // path would still carry the source's project_id, leaving the
    // file orphaned to the Files tab of the user's pipeline project.
    // `IS DISTINCT FROM` keeps both UPDATEs no-ops when nothing
    // changed (no useless updated_at bumps on every re-deploy).
    await client.query(
      `UPDATE project_files
          SET parent_id  = $1,
              project_id = $2
        WHERE id = (SELECT file_id FROM datasets WHERE id = $3)
          AND (parent_id IS DISTINCT FROM $1 OR project_id IS DISTINCT FROM $2)`,
      [outputParentId, pipelineProjectId, producedDatasetId],
    );
    // Keep the datasets row's project_id in sync too — the column is
    // denormalised from project_files for fast list queries; if they
    // drift, the dataset surfaces in one project's view but not the
    // other's.
    await client.query(
      `UPDATE datasets
          SET project_id = $1
        WHERE id = $2 AND project_id IS DISTINCT FROM $1`,
      [pipelineProjectId, producedDatasetId],
    );
  }

  // Serialize concurrent builds writing THIS produced dataset (P0.4). Xact-scoped
  // advisory lock → released on COMMIT/ROLLBACK. Acquired before the delta read +
  // strategy DELETE/INSERT so the whole write critical section is serialized. One
  // lock per output tx → deadlock-free. Today the atomic write masks the missing
  // lock; the native external write (2d.1) won't, and append-from-max needs it.
  await lockDatasetForWrite(client, producedDatasetId);

  // 5. Refresh schema on the dataset row. The caller's SAVEPOINT
  //    rolls this back along with the row-write below if anything
  //    explodes, so the previous materialisation survives a
  //    re-deploy crash.
  await client.query(
    `UPDATE datasets SET schema = $1::jsonb, column_count = $2 WHERE id = $3`,
    [JSON.stringify(outputSchema), outputSchema.length, producedDatasetId],
  );

  // 7. Dispatch the row-write to the resolved strategy. The strategy
  //    owns DELETE/INSERT/MERGE per its mode; the materialiser stays
  //    generic. All strategies run inside the caller's SAVEPOINT so
  //    a throw rolls back the schema update from step 5 too.
  //    Wrapping in a perf timer lets us emit a single observability
  //    line per output with mode + counts + duration — the deploy
  //    worker propagates it further into the structured worker log
  //    so operators can grep by `[dataset-write-strategy]`.
  // ── Incremental computation: resolve the delta window. The requested
  //    mode is propagated from the canvas; the per-build gate downgrades
  //    to a full read unless EVERY source transaction since the watermark
  //    is an append (a SNAPSHOT rewrite can't be merged as a delta).
  //    `buildStart` bounds the window so commits during the build land in
  //    the NEXT one (race-safe).
  const buildStart = new Date().toISOString();
  let sourceDelta: { low: string; high: string } | undefined;
  if ((input.readMode ?? 'snapshot') === 'incremental') {
    const wmRes = await client.query<{ source_watermark: string | null }>(
      `SELECT source_watermark FROM datasets WHERE id = $1`,
      [producedDatasetId],
    );
    const low = watermarkLowerBound(wmRes.rows[0]?.source_watermark ?? null);
    const kindsRes = await client.query<{ type: string }>(
      `SELECT type FROM dataset_transactions_all
        WHERE dataset_id = $1 AND status = 'committed'
          AND committed_at > $2::timestamptz AND committed_at <= $3::timestamptz`,
      [output.sourceDatasetId, low, buildStart],
    );
    // H6 · si la ventana contiene una escritura nativa, sus filas NO están en
    // `dataset_rows` y el delta las perdería para siempre → rebuild completo.
    const nativeRes = await client.query(
      nativeWritesInWindowSql('$1', '$2', '$3'),
      [output.sourceDatasetId, low, buildStart],
    );
    if (windowAllowsDelta(kindsRes.rows.map((r) => r.type), nativeRes.rows.length > 0)) {
      sourceDelta = { low, high: buildStart };
    }
  }

  // The transaction TYPE describes the WRITE for downstream consumers,
  // independent of the read: append modes grow the output (APPEND),
  // replace modes rewrite it whole (SNAPSHOT). The read-side delta
  // (`sourceDelta`) only narrows what the strategy scans.
  const outputTxnType: 'SNAPSHOT' | 'APPEND' =
    effectiveWriteMode === 'append_new' || effectiveWriteMode === 'append_always'
      ? 'APPEND'
      : 'SNAPSHOT';
  const transactionId = randomUUID();

  const strategy = resolveStrategy(effectiveWriteMode);
  const t0 = performance.now();
  // LINCHPIN: route the strategy's SOURCE read through the facade (source-resolver)
  // — PG no-op (mode=off / delta) or hydrate a native source to a temp in THIS tx —
  // so a strategy whose upstream flipped to iceberg_native reads its rows instead of
  // a drained dataset_rows. Delta forces PG (the ledger window is PG). The TARGET
  // read (merge/append) stays PG for now (Tier B → facade, later).
  const { sourceTable } = await resolvePipelineSource(
    client, output.sourceDatasetId, workspaceId, { hasDelta: !!sourceDelta },
  );
  // ── Write seam — pipeline.output surface ──
  // Route the strategy's write through resolveDatasetRowSink so the pipeline output
  // is seam-covered + flippable. defaultMode=pg → sink.run() takes postgres() today.
  // The iceberg arm materialises the output natively (R2 + Iceberg snapshot + PG
  // metadata via facade.write). A first deploy (empty target) is a plain replace;
  // a re-deploy preserves via the strategy's declared native semantics
  // (`nativeReplayMode` / `nativeAppendNew`). A strategy with neither fails loud —
  // never a silent wrong write.
  const strategyCtx: WriteContext = {
    sourceDatasetId: output.sourceDatasetId,
    sourceTable,
    primaryKeys,
    upstreamSchema,
    outputSchema,
    output,
    sourceDelta,
  };
  const sink = await resolveDatasetRowSink('pipeline.output', producedDatasetId, {
    workspaceId,
  });
  const writeResult = await sink.run<WriteResult>({
    // D·5 · sin brazo Postgres: el `strategy.apply(ctx)` que emitía la sentencia
    // contra `dataset_rows` se fue con el plano. `pipeline.output` declara
    // `iceberg_native`, así que el seam resuelve iceberg SIEMPRE.
    iceberg: async (): Promise<WriteResult> => {
      // 2d.3 B4: el delta nativo (opción A) — el compute narra su source a la ventana
      // `(low,high]` (computeReplaceSql delta-aware, vía strategyCtx.sourceDelta) y el
      // dispatch de re-deploy lo aplica (upsert/append/append_new). `windowAllowsDelta`
      // garantiza que ningún SNAPSHOT entra en la ventana → el delta es aditivo → seguro.
      // ASUNCIÓN (TODO Fase 5): el read de la ventana sigue en dataset_rows (el ledger es
      // PG; source-resolver fuerza PG para delta) → correcto mientras el SOURCE no se
      // drene; al drenar hará falta el read nativo de la ventana (Iceberg incremental
      // scan) o Karma. Ver docs/architecture/2d3-b4-delta-native.md.
      const compute = strategy.computeReplaceSql?.(strategyCtx);
      if (!compute) {
        throw new Error(
          `[pipeline.output] write mode "${effectiveWriteMode}" has no native compute — Tier B. Pin this dataset to pg.`,
        );
      }
      // Probe #0 — first-deploy vs re-deploy by the FRESHNESS ORACLE (a succeeded
      // native snapshot), NOT count(*) dataset_rows: a drained native target reads
      // as 0 there → would silently REPLACE the accumulated history. The oracle is
      // also correct across the pg→native flip (no native snapshot yet ⇒ replace
      // baseline). This arm no longer touches dataset_rows.
      const fresh = await icebergFreshness(producedDatasetId);
      let nativeMode: NativeWriteMode = 'replace';
      let rowFilter: ((row: Row) => boolean) | undefined;
      if (fresh.hasSucceededSnapshot) {
        // Re-deploy: preserve/merge with the existing native snapshot.
        if (strategy.nativeAppendNew) {
          // B3: anti-join the compute against the target's EXISTING PKs (read via
          // the facade → the target-read that stays native) and append only the new
          // ones. append_new always has a PK (writeModeRequiresPrimaryKeys).
          rowFilter = await buildAppendNewFilter(producedDatasetId, primaryKeys, workspaceId);
          nativeMode = 'append';
        } else if (strategy.nativeReplayMode) {
          // ml-runner merges server-side: upsert (merge by PK) or append (accumulate).
          if (strategy.nativeReplayMode === 'upsert' && primaryKeys.length === 0) {
            // `default` allows no PK; a merge without a key can't preserve — fail
            // loud rather than silently overwrite what the user meant to keep.
            throw new Error(
              `[pipeline.output] re-deploy of "${effectiveWriteMode}" native needs a primary key ` +
                'to merge (upsert) but none is set — Tier B. Pin this dataset to pg or set a PK.',
            );
          }
          nativeMode = strategy.nativeReplayMode;
        } else {
          throw new Error(
            `[pipeline.output] re-deploy of write mode "${effectiveWriteMode}" native ` +
              'is Tier B — no native replay semantics yet. Pin this dataset to pg.',
          );
        }
      }
      const rowsWritten = await writeOutputToTrident(client, {
        datasetId: producedDatasetId,
        workspaceId,
        computeSql: compute.sql,
        params: compute.params,
        columns: outputSchema,
        writeMode: nativeMode,
        rowFilter,
        sourceRefs: [{ datasetId: output.sourceDatasetId }],
      });
      // rowsPreserved/Skipped aren't observable from the native side (ml-runner
      // merges server-side); rowsWritten is the CommitResult count.
      return { rowsWritten, rowsSkipped: 0, rowsPreserved: 0 };
    },
  });
  const durationMs = Math.round(performance.now() - t0);

  // Emit the build transaction (so other pipelines can delta off this
  // output) + advance the watermark to this build's upper bound.
  await client.query(
    `INSERT INTO pipeline_build_transactions
       (id, dataset_id, workspace_id, type, status, row_count, committed_at)
     VALUES ($1, $2, $3, $4, 'committed', $5, $6::timestamptz)`,
    [transactionId, producedDatasetId, workspaceId, outputTxnType, writeResult.rowsWritten, buildStart],
  );
  await client.query(
    `UPDATE datasets SET source_watermark = $1::timestamptz WHERE id = $2`,
    [buildStart, producedDatasetId],
  );
  workerLogger.info(
    {
      outputId: output.outputId,
      outputName: output.name,
      writeMode: effectiveWriteMode,
      primaryKeys,
      rowsWritten: writeResult.rowsWritten,
      rowsSkipped: writeResult.rowsSkipped,
      rowsPreserved: writeResult.rowsPreserved,
      durationMs,
    },
    '[dataset-write-strategy] applied',
  );

  // 7.5 Reconcile JSONB keys with the current output schema. Strips
  //     keys left behind by prior deploys whose projection contained
  //     columns the user has since excluded / renamed. No-op on first
  //     deploys (rows are all freshly-written, clean JSONB) and on
  //     re-deploys where the schema didn't change (the SQL predicate
  //     skips any row whose key-set is already a subset). See
  //     `lib/workers/pipelines/schema-reconcile.ts` for the rationale.
  const expectedKeys = outputSchema.map((c) => c.name);
  const reconcileResult = await reconcileDatasetSchema(
    client,
    producedDatasetId,
    expectedKeys,
  );
  if (reconcileResult.rowsReconciled > 0) {
    workerLogger.info(
      {
        outputId: output.outputId,
        outputName: output.name,
        rowsReconciled: reconcileResult.rowsReconciled,
      },
      '[dataset-schema-reconcile] stripped stale JSONB keys',
    );
  }

  const rowCount = writeResult.rowsWritten;

  // Bring the dataset to the same "fresh + active" state ingest /
  // polling-sync use, so the Datasets tab freshness indicator and
  // status filters treat it equivalently to any other first-class
  // dataset. `status='active'` is the ingest writer convention;
  // `last_sync_at = now()` keeps the "N min ago" chip accurate.
  await client.query(
    `UPDATE datasets
        SET row_count    = $1,
            status       = 'active',
            sync_error   = NULL,
            last_sync_at = now()
      WHERE id = $2`,
    [rowCount, producedDatasetId],
  );

  // 8. Enforce build-time data expectations against the fully-written,
  //    reconciled rows. Expectations are pure validators — we hand them
  //    a read-only `query` (never the write client) so a check can only
  //    assert, never mutate the dataset or its PK metadata. A 'fail'-
  //    behavior expectation that doesn't hold throws — the caller's
  //    SAVEPOINT then rolls back every write above (rows, schema, build
  //    transaction, watermark, status), so bad data never reaches
  //    consumers. 'warn'-behavior failures return as warnings the deploy
  //    task surfaces without failing the build.
  const { warnings: expectationWarnings } = await runExpectations(output.expectations, {
    query: (sql, params) => client.query(sql, params).then((r) => r.rows),
    datasetId: producedDatasetId,
    outputSchema,
    outputName: output.name,
  });

  return {
    producedDatasetId,
    outputSchema,
    rowCount,
    writeResult,
    effectiveWriteMode,
    expectationWarnings,
  };
}


// ──────────────────────────────────────────────────────────────────
// Schema resolution
// ──────────────────────────────────────────────────────────────────

/** Load the source dataset only if it belongs to the deploy's
 *  workspace. The `AND workspace_id = $2` filter is the first layer
 *  of defense-in-depth: a cross-workspace source id never even
 *  surfaces in worker memory. The caller still asserts via
 *  `assertWorkspaceMatch` as a belt-and-suspenders check in case
 *  this query is ever refactored without keeping the filter. */
async function loadSourceDataset(
  client: PoolClient,
  sourceDatasetId: string,
  workspaceId: string,
): Promise<DatasetRow | null> {
  const { rows } = await client.query<DatasetRow>(
    `SELECT id, workspace_id, project_id, file_id, schema, tier
       FROM datasets
      WHERE id = $1 AND workspace_id = $2`,
    [sourceDatasetId, workspaceId],
  );
  return rows[0] ?? null;
}

async function resolveUpstreamSchema(
  client: PoolClient,
  sourceDatasetId: string,
  fallback: SchemaColumn[],
): Promise<SchemaColumn[]> {
  const { rows } = await client.query<TransformPathOwnerRow>(
    `SELECT output_schema
       FROM transform_paths
      WHERE output_dataset_id = $1
      LIMIT 1`,
    [sourceDatasetId],
  );
  const owner = rows[0];
  if (owner?.output_schema && owner.output_schema.length > 0) {
    return owner.output_schema;
  }
  return fallback;
}


// ──────────────────────────────────────────────────────────────────
// User-edit projection
// ──────────────────────────────────────────────────────────────────

export function applySchemaEdits(
  upstream: SchemaColumn[],
  output: DatasetOutputNodeSpec,
): SchemaColumn[] {
  const excluded = new Set(output.excludedColumns ?? []);
  const renames = output.columnNames ?? {};
  const overrides = output.typeOverrides ?? {};
  const added = output.addedColumns ?? [];

  const result: SchemaColumn[] = [];
  for (const col of upstream) {
    if (excluded.has(col.name)) continue;
    const renamed = (renames[col.name] ?? '').trim();
    result.push({
      name: renamed || col.name,
      type: overrides[col.name] ?? col.type,
      nullable: col.nullable,
      isPrimaryKey: col.isPrimaryKey,
    });
  }
  for (const add of added) {
    if (!add?.name) continue;
    if (excluded.has(add.name)) continue;
    // Added columns are inherently nullable — they're projected as
    // NULL until the user wires a default / expression upstream.
    result.push({ name: add.name, type: add.type || 'String', nullable: true });
  }
  return result;
}

/** Resolve the EFFECTIVE merge key, unifying it with the dataset's PK:
 *  the user's explicit pick wins; otherwise, for PK-requiring modes,
 *  fall back to the upstream-forwarded PK columns (the dataset's
 *  canonical key, detected at ingest) so the merge key defaults to the
 *  dataset's PK and nothing has to be re-picked. Non-PK modes resolve to
 *  an empty key (their strategies ignore it). */
export function resolveEffectivePrimaryKeys(
  picked: string[],
  upstreamPkNames: string[],
  requiresPrimaryKeys: boolean,
): string[] {
  if (picked.length > 0) return picked;
  return requiresPrimaryKeys ? upstreamPkNames : [];
}

/** Unify the produced dataset's PK marker with the write-mode merge key:
 *  stamp `isPrimaryKey: true` on exactly the merge-key columns and clear
 *  it everywhere else, so `datasets.schema` always reflects the key the
 *  build actually merges on — one canonical PK that can never drift from
 *  the merge key. Caller invokes this only for PK-requiring modes with a
 *  non-empty key; non-PK modes keep the upstream-forwarded flags. */
export function reconcileOutputPrimaryKey(
  schema: SchemaColumn[],
  primaryKeys: string[],
): SchemaColumn[] {
  const pkSet = new Set(primaryKeys);
  return schema.map((c) => ({ ...c, isPrimaryKey: pkSet.has(c.name) }));
}

// Projection SQL helpers (sourceProjection / buildOutputProjection /
// quoteIdent / cast tables) live in `./dataset-write-strategies/
// projection-sql.ts` so every strategy can compose the same CTE
// without duplicating cast logic. `applySchemaEdits` above stays here
// because it produces the SchemaColumn[] persisted on `datasets.schema`
// — that's metadata, not SQL.


// ──────────────────────────────────────────────────────────────────
// Output dataset create / lookup
// ──────────────────────────────────────────────────────────────────

/** Does this dataset exist AND belong to the given workspace?
 *  Workspace filter is at SELECT time — a cross-workspace `datasetId`
 *  surfaces here as `false`, never as a row in worker memory. Used
 *  by the re-deploy idempotency check to decide whether to reuse the
 *  previously-produced dataset id or create a new one. */
async function datasetExists(
  client: PoolClient,
  datasetId: string,
  workspaceId: string,
): Promise<boolean> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM datasets WHERE id = $1 AND workspace_id = $2`,
    [datasetId, workspaceId],
  );
  return rows.length > 0;
}

export interface DatasetArtifactInput {
  /** Pre-minted dataset id to create the row under. When omitted the DB
   *  generates one (legacy / output path). The model path supplies the
   *  id its canvas node already carries (`producedDatasetId`, minted at
   *  spawn) so the design-time wiring and the deployed row share one id. */
  id?: string;
  workspaceId: string;
  /**
   * ⭐ W4·1 — el proyecto de Files al que pertenece el SATÉLITE, **si lo tiene**.
   *
   * `null` = el dataset vive sólo en su coordenada del Warehouse
   * (`catalog › schema › table`), sin sitio en el árbol de Files. Es el caso de un
   * `CREATE TABLE` desde el SQL Editor: **no tiene proyecto ni carpeta**, y la
   * alternativa —inventarle uno de relleno— sería fabricar exactamente la deriva
   * que W5·c acaba de censar.
   *
   * Va de la mano de `satellite: false`: un satélite vive en `project_files`, que
   * sí necesita proyecto. Pedir uno sin el otro es contradictorio y se rechaza
   * arriba, donde el error puede decir por qué (ver `assertTenancy`).
   *
   * ⚠️ La casa canónica de un dataset **no es ésta**: es `schema_id`, que es NOT
   * NULL desde D2. Ésta es la del satélite, y por eso puede faltar.
   * Migración: `20261275_datasets_project_opcional.sql`.
   */
  projectId: string | null;
  createdBy: string;
  parentId: string | null;
  name: string;
  service: string;
  metadata: Record<string, unknown>;
  schema: SchemaColumn[];
  /** Warehouse coordinate to stamp on `datasets.schema_id`. When null /
   *  omitted the row inserts with NULL schema_id and the
   *  `datasets_derive_schema` trigger falls back to main.default. */
  schemaId?: string | null;
  /** Medallion tier of the produced dataset, or null (untiered/normal) —
   *  the default: a derivation of normal data stays normal. Derived outputs
   *  pass the inherited tier so a silver/gold source keeps its tier. SSOT:
   *  lib/datasets/tier.ts. */
  tier?: DatasetTier | null;
  /**
   * I·2a.2 — nacer SIN satélite de Files (`file_id NULL`). Por defecto `true`
   * (crea el satélite), que es lo que hacen todos los llamantes de hoy.
   *
   * **Y con ello cambia dónde vive el carrier de gobernanza, necesariamente.**
   * `input.metadata` viaja hoy en `project_files.metadata`; sin satélite no hay
   * dónde ponerlo, así que se estampa en **`datasets.metadata`** — la columna que
   * `20261239` creó, que el contrato D1 declara CANÓNICA, y que el lector ya
   * prefiere desde I·3a (`resolveCarrier`). No es un caso especial inventado para
   * este llamante: es el primer uso real del carrier canónico, y llega por donde
   * tenía que llegar — un objeto que nace fuera del árbol de Files.
   *
   * Los 101 datasets satelitados NO se tocan: con `satellite` por defecto, el
   * carrier sigue exactamente donde estaba.
   */
  satellite?: boolean;
  /**
   * ADOPTAR un satélite que YA existe, en vez de crear uno.
   *
   * Es el tercer modo, y lo destapó `/api/datasets/parse`: ahí el
   * `project_files` nació antes (es el fichero que el usuario subió) y el dataset
   * llega DESPUÉS, al parsearlo. No es «con satélite» ni «sin satélite» — es un
   * objeto que se acopla a una fila del árbol de Files que ya estaba.
   *
   * Precedencia: `fileId` gana sobre `satellite`. Si viene, no se crea nada.
   */
  fileId?: string;
  /** `project_files.source_id` del satélite. Por defecto `''`, que es lo que esta
   *  función hardcodeaba; los caminos con credencial estampan la suya. */
  satelliteSourceId?: string;
  /** `project_files.type` del satélite. Por defecto `'dataset'` — que es lo que
   *  esta función hardcodeaba, y en producción son 90 de 97. Los artefactos
   *  file-backed usan el suyo (`media_set`, `unstructured_dataset`) y de él
   *  depende cómo los pinta el árbol de Files. */
  satelliteType?: string;
  /** Nombre visible. Por defecto `name` — que es lo que esta función asumía
   *  siempre, y `app/api/datasets/route.ts` NO: usa `displayName || name`. */
  displayName?: string;
  /** La credencial de origen del objeto, cuando la tiene (fuentes conectadas). */
  credentialId?: string | null;
  /** `content_type` / `storage_backend`: la forma física del objeto (tabular vs
   *  file-backed, y dónde viven sus bytes cuando no es el lakehouse). */
  contentType?: string | null;
  storageBackend?: string | null;
  /** El SELECT de una VIEW. Es IDENTIDAD, no config: `view_definition` NOT NULL es
   *  lo que hace que el átomo sea una View y no una Table (Anillo 1 de
   *  `warehouse-index.md`). Por eso entra en la puerta y no en un UPDATE. */
  viewDefinition?: string | null;
  /** M4 · El CONTRATO de la vista (forma del Iceberg View Spec). Sólo para vistas: el
   *  CHECK `datasets_view_contract_ck` exige que toda vista lo lleve, así que una vista
   *  sin contrato **no entra** — no es un adorno opcional, es la condición de existir. */
  viewContract?: {
    dialect: string;
    defaultCatalog?: string | null;
    defaultNamespace: string[];
    bindings?: Record<string, string> | null;
    versionId: number;
    summary?: Record<string, unknown> | null;
  };
  /** La sincronización que produce este dataset. Es procedencia, no estadística:
   *  dice de dónde VIENE el objeto, que es exactamente lo que el catálogo no
   *  puede saber. */
  syncFileId?: string | null;
  /**
   * Relaciones introspectadas del origen (JSON opaco).
   *
   * ⚠️ `undefined` y `[]` NO son lo mismo aquí, y el llamante que lo trajo lo
   * documenta: `undefined` = «no se miró» → se omite y manda el DEFAULT
   * `'[]'::jsonb`; `[]` = «se miró y no hay» → se estampa. La puerta respeta esa
   * distinción porque los opcionales ausentes no entran en la sentencia.
   */
  foreignKeys?: unknown[];
}

// ── I·2b · LO QUE ESTA PUERTA NO ACEPTA, Y POR QUÉ ────────────────────────────
//
// `row_count`, `size_bytes`, `column_count` (más allá de derivarlo del esquema),
// `last_sync_at`, `status` distinto de 'active', `current_transaction_id`.
//
// No es una omisión: es §4 de docs/architecture/warehouse-index.md. Son hechos que
// el catálogo Iceberg YA SABE y que Postgres copia — el andamio cuya autoridad
// reclama el reconciliador de N·2c. Si entraran aquí, el nacimiento los estamparía
// «gratis» y la copia quedaría escondida dentro de la puerta, que es el sitio
// donde más caro sale retirarla después.
//
// Un escritor que de verdad los necesite hoy los pone en un UPDATE aparte:
// visible, greppable y retirable de un barrido cuando llegue W·1. La firma de
// arriba es, deliberadamente, la definición ejecutable de «objeto gobernado».

/** Create the project_files satellite + datasets row for a produced
 *  pipeline artifact. Shared by the dataset-output materialiser and the
 *  model-predictions materialiser — produced artifact kinds differ only
 *  in `service` + `metadata`. */
/**
 * La puerta NEGÓ. Es un error de gobernanza, no de base de datos: el objeto no se
 * crea porque la coordenada pedida no es del workspace que la pide.
 */
export class GovernanceViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernanceViolationError';
  }
}

/**
 * I·2 · §4·1 — LA PUERTA VALIDA TENENCIA.
 *
 * Es lo que la convierte de chokepoint en frontera. `warehouse-index.md` §5.2
 * enumera siete piezas de gobernanza que se leen en la UI y **no impiden nada**, y
 * cierra con *«Index hoy sabe quién debería poder ver qué, y no lo impide»*. Una
 * puerta de escritura que sólo registra sería la octava.
 *
 * Es el simétrico de lo que `runQuery` ya hace en LECTURA (el rechazo
 * `cross-workspace` por tabla). Aquí se comprueban las tres referencias que un
 * nacimiento cruza, y las tres pueden venir de fuera:
 *
 *   · el PROYECTO donde se ancla,
 *   · el SATÉLITE que adopta (si adopta), y
 *   · la COORDENADA del Warehouse (`schema_id`).
 *
 * Una sola consulta cada una, y sólo en el camino de CONTROL — que es exactamente
 * donde `index-frontier.md` dice que Index debe estar: raro, caro por operación y
 * autoritativo. Nunca en el camino de datos.
 */
async function assertTenancy(client: PoolClient, input: DatasetArtifactInput): Promise<void> {
  const mismatch = (qué: string, id: string, dueño: string | null): never => {
    throw new GovernanceViolationError(
      `[index-door] ${qué} ${id} no pertenece al workspace ${input.workspaceId}` +
        (dueño ? ` (es de ${dueño})` : ' (no existe)'),
    );
  };

  // ⭐ W4·1 · el proyecto es OPCIONAL, y su ausencia tiene una condición.
  //
  // Sin proyecto sólo se puede nacer SIN SATÉLITE: un satélite es una fila de
  // `project_files`, que necesita proyecto sí o sí. Comprobarlo aquí —y no dejar
  // que reviente el INSERT del satélite tres pasos más abajo— es lo que hace que
  // el error diga *qué* falta en vez de un NOT NULL violation sobre otra tabla.
  const creaSatelite = !(typeof input.fileId === 'string' && input.fileId.length > 0)
    && input.satellite !== false;
  if (input.projectId === null || input.projectId === undefined) {
    if (creaSatelite) {
      throw new GovernanceViolationError(
        '[index-door] un dataset sin `projectId` sólo puede nacer sin satélite: ' +
          'pasa `satellite: false` (o un `fileId` que adoptar). Un satélite vive en ' +
          '`project_files`, y eso exige proyecto.',
      );
    }
  } else {
    const proj = await client.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM user_projects WHERE id = $1`, [input.projectId],
    );
    if (!proj.rows[0] || proj.rows[0].workspace_id !== input.workspaceId) {
      mismatch('el proyecto', input.projectId, proj.rows[0]?.workspace_id ?? null);
    }
  }

  if (input.fileId) {
    const f = await client.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM project_files WHERE id = $1`, [input.fileId],
    );
    if (!f.rows[0] || f.rows[0].workspace_id !== input.workspaceId) {
      mismatch('el satélite', input.fileId, f.rows[0]?.workspace_id ?? null);
    }
  }

  if (input.schemaId) {
    const s = await client.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM schemas WHERE id = $1`, [input.schemaId],
    );
    if (!s.rows[0] || s.rows[0].workspace_id !== input.workspaceId) {
      mismatch('el schema del Warehouse', input.schemaId, s.rows[0]?.workspace_id ?? null);
    }
  }
}

/**
 * I·3b · EL CARRIER SE PARTE — la gobernanza al canónico, la config al satélite.
 *
 * El movimiento que cierra la Prioridad 1, y sale de una sola función porque
 * **todos los nacimientos pasan ya por aquí** (I·2). Ningún productor cambia.
 *
 * La regla, y es la del pilar entero: **`datasets.metadata` es de INDEX;
 * `project_files.metadata` es de la APP.** La procedencia —de dónde viene un dato,
 * bajo qué acuerdo, de qué contraparte— es gobernanza y vive con el objeto
 * gobernado, no en el satélite del árbol de Files, que es un detalle de
 * presentación y que **los objetos nuevos ya ni tienen** (cinco caminos nacen con
 * `file_id NULL` a propósito).
 *
 * Y no cuesta backfill: el censo midió **0 de 101** filas con procedencia. Es la
 * única ventana en la que este movimiento es gratis, y se cierra sola en cuanto
 * nazca la primera derivación.
 *
 * Sin satélite, todo va al canónico — no hay nada que partir.
 */
export function splitCarrier(
  metadata: Record<string, unknown>,
  hasSatellite: boolean,
): { governance: Record<string, unknown> | null; app: Record<string, unknown> } {
  if (!hasSatellite) return { governance: metadata, app: {} };
  const { provenance, tags, classification, ...app } = metadata;
  const governance: Record<string, unknown> = {};
  if (provenance !== undefined) governance.provenance = provenance;
  if (tags !== undefined) governance.tags = tags;
  if (classification !== undefined) governance.classification = classification;
  return { governance: Object.keys(governance).length ? governance : null, app };
}

export async function createDatasetArtifact(
  client: PoolClient,
  input: DatasetArtifactInput,
): Promise<{ datasetId: string; fileId: string | null }> {
  await assertTenancy(client, input);

  // Tres modos, no dos: CREAR el satélite (el de siempre), ADOPTAR uno que ya
  // existe (`fileId` — el caso de /api/datasets/parse), o NINGUNO.
  const adopted = typeof input.fileId === 'string' && input.fileId.length > 0;
  const creates = !adopted && input.satellite !== false;

  // I·3b — el carrier se PARTE: la gobernanza al canónico, la config al satélite.
  // Nunca la misma clave en los dos sitios; el lector (`resolveCarrier`) los funde
  // con el canónico ganando, así que la unión es exactamente lo de antes.
  //
  // Un satélite ADOPTADO cuenta como «no lo escribe esta puerta»: su metadata es
  // del fichero (nombre, tamaño, parseo), la escribió otro y sobrescribirla sería
  // pisar información ajena. Ahí va todo al canónico.
  const { governance, app } = splitCarrier(input.metadata, creates);

  let fileId: string | null = adopted ? (input.fileId as string) : null;
  if (creates) {
    const fileRes = await client.query<{ id: string }>(
      `INSERT INTO project_files
         (project_id, workspace_id, created_by, parent_id, name, type, source_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [input.projectId, input.workspaceId, input.createdBy, input.parentId, input.name, input.satelliteType ?? 'dataset', input.satelliteSourceId ?? '', JSON.stringify(app)],
    );
    fileId = fileRes.rows[0].id;
  }

  const carrier = governance ? JSON.stringify(governance) : null;

  const params: unknown[] = [
    input.id ?? null, input.workspaceId, input.createdBy, input.projectId, fileId,
    input.service, input.name, input.displayName ?? input.name,
    JSON.stringify(input.schema), input.schema.length,
    input.schemaId ?? null, input.tier ?? null, carrier,
  ];

  /**
   * ⚠️ OMITIR ≠ PASAR NULL, y aquí la diferencia es portante.
   *
   * `content_type` y `storage_backend` llevan DEFAULT en la columna: los 28
   * datasets nacidos por esta puerta tienen `table` / `postgres` **sin que nadie
   * los escriba nunca**. Estampar `NULL` explícito ANULA ese default y les
   * cambiaría la forma física declarada. Por eso el opcional que no viene no se
   * añade a la sentencia: se deja que mande la base de datos.
   *
   * Un `null` EXPLÍCITO del llamante sí se transmite — es una intención, no una
   * ausencia.
   */
  const extraCols: string[] = [];
  const extraVals: string[] = [];
  const optional = (col: string, value: unknown): void => {
    if (value === undefined) return;
    params.push(value);
    extraCols.push(col);
    extraVals.push(`$${params.length}`);
  };
  optional('credential_id', input.credentialId);
  optional('content_type', input.contentType);
  optional('storage_backend', input.storageBackend);
  optional('view_definition', input.viewDefinition);
  optional('view_dialect', input.viewContract?.dialect);
  optional('view_default_catalog', input.viewContract?.defaultCatalog);
  optional('view_default_namespace', input.viewContract?.defaultNamespace);
  optional('view_bindings', input.viewContract ? JSON.stringify(input.viewContract.bindings ?? {}) : undefined);
  optional('view_version_id', input.viewContract?.versionId);
  optional('view_summary', input.viewContract ? JSON.stringify(input.viewContract.summary ?? {}) : undefined);
  optional('sync_file_id', input.syncFileId);
  optional('foreign_keys', input.foreignKeys === undefined ? undefined : JSON.stringify(input.foreignKeys));

  const dsRes = await client.query<{ id: string }>(
    `INSERT INTO datasets
       (id, workspace_id, created_by, project_id, file_id, service,
        name, display_name, schema, column_count, status, schema_id, tier, metadata${extraCols.length ? `, ${extraCols.join(', ')}` : ''})
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', $11, $12, $13${extraVals.length ? `, ${extraVals.join(', ')}` : ''})
     RETURNING id`,
    params,
  );
  return { datasetId: dsRes.rows[0].id, fileId };
}

async function createOutputDataset(
  client: PoolClient,
  workspaceId: string,
  pipelineProjectId: string,
  source: DatasetRow,
  output: DatasetOutputNodeSpec,
  outputSchema: SchemaColumn[],
  deployedBy: string,
  outputParentId: string | null | undefined,
): Promise<string> {
  // Warehouse-paradigm placement. An output's canonical home is its Warehouse
  // coordinate (`datasets.schema_id` → main.default, assigned by the
  // `datasets_derive_schema` trigger — decoupled from projects). The
  // project_files satellite is only a thin Files pointer, so it is owned by the
  // PIPELINE that produced the output, NEVER dumped "next to the source dataset"
  // (the retired legacy default route). `project_id` MUST match the parent
  // folder's project or the Files tab hides the row.
  //   string           → user picked a folder → parent = that folder, project =
  //                       pipeline's project (validated against pipeline.project_id).
  //   undefined / null → no folder picked (or the picked one is gone) → the
  //                       pipeline's project ROOT. Matches the model-node
  //                       materialiser (which already lands at pipelineProjectId/root).
  let parentId: string | null;
  const projectId: string = pipelineProjectId;
  if (typeof outputParentId === 'string') {
    parentId = outputParentId;
  } else {
    parentId = null;
  }

  console.log('[PipelineDeploy] createOutputDataset:', {
    outputName: output.name,
    outputId: output.outputId,
    outputParentId,
    resolvedParentId: parentId,
    resolvedProjectId: projectId,
    sourceProjectId: source.project_id,
    pipelineProjectId,
  });

  // Fase D — propaga la gobernanza AGUAS ARRIBA: el output hereda la procedencia del
  // source (counterparty / edc_transfer_id / upstream lineage) en vez de guardar solo
  // el id del padre inmediato → la gobernanza NO se evapora en la derivación.
  const provenance = await mergeUpstreamProvenance([{ datasetId: source.id }]);

  // Medallion: el output HEREDA el tier del source (derivar limpia/transforma,
  // no cambia la capa). Un source NORMAL (untiered) → output normal; un source
  // con tier lo propaga. El helper generaliza a joins/splits multi-source (max
  // del rank). El usuario puede promover/tier-ar después. SSOT: lib/datasets/tier.ts.
  const tier = inheritedTier([tierOrNull(source.tier)]);

  const { datasetId } = await createDatasetArtifact(client, {
    workspaceId,
    projectId,
    createdBy: deployedBy,
    parentId,
    name: output.name,
    service: 'pipeline_output',
    metadata: {
      service: 'pipeline_output',
      pipeline_output_id: output.outputId,
      source_dataset_id: source.id,
      ...(provenance ? { provenance } : {}),
    },
    schema: outputSchema,
    // Warehouse coordinate the user picked in "Select location" (or null →
    // the trigger assigns main.default). This is the output's home in the
    // Warehouse, independent of the Files satellite placement above.
    schemaId: output.warehouseSchemaId ?? null,
    tier,
  });
  return datasetId;
}
