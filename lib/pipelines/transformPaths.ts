// lib/pipelines/transformPaths.ts
// ═══════════════════════════════════════════════════════════════════
// Transform Path artifact lifecycle.
//
// A `transform_path` is a canvas-level artifact that wraps a sheet of
// transform widgets and their materialised output. It's created the
// first time the user hits Apply and updated in place on subsequent
// applies (so downstream consumers never see reference rot).
//
// This module owns:
//   - `nextTransformPathName(existing)` — auto-numbering helper
//     ("Transform path (1)", "(2)", …). Pure, unit-testable.
//   - `applyTransformPath(...)` — orchestrates the full Apply flow:
//     compile → materialise (create-or-truncate output dataset_rows) →
//     update transform_paths state. Reuses the pool + capabilities
//     cache + ProblemReport persistence from `runtime.ts`.
//
// HTTP routes wire Supabase RLS for auth + metadata; the heavy SQL
// (CTE chain, dataset_rows insert) flows through the pg pool here.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';
import {
  getRuntimePool,
  getRuntimeCapabilities,
  persistProblems,
  JOIN_MAX_OUTPUT_ROWS,
} from './runtime';
import { compileStack, type SchemaColumn } from './sqlCompiler';
import {
  buildSourceCTE,
  buildNamedSourceCTE,
  combineSourceWithChain,
} from './sourceCte';
import { resolvePipelineSource } from './source-resolver';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { lockDatasetForWrite, lockDatasetsForWrite } from './dataset-build-lock';
import { writeOutputToTrident } from './native-output-write';
import { mergeUpstreamProvenance } from '@/lib/compute/junction';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { inheritedTier, tierOrNull, type DatasetTier } from '@/lib/datasets/tier';
import type { ReadMode } from './readMode';
import { planArtifactBuild, watermarkLowerBound, windowAllowsDelta, nativeWritesInWindowSql } from './incremental';
import type { WidgetState } from './transformSpecs';
import type { ProblemReport } from './problems';
import {
  JOIN_SPEC_KIND,
  JOIN_WIDGET_ID,
  type JoinSpec,
} from './joinSpec';
import {
  validateAndCompileJoin,
  JOIN_LEFT_CTE,
  JOIN_RIGHT_CTE,
} from './compilers/join';
import {
  SPLIT_SPEC_KIND,
  SPLIT_WIDGET_ID,
  type SplitSpec,
  type SplitOutputBranch,
} from './splitSpec';
import { validateAndCompileSplit } from './compilers/split';
import { randomUUID } from 'node:crypto';

// ─────────────────────────────────────────────── Auto-numbering

const TP_NAME_PATTERN = /^Transform path \((\d+)\)$/;

/** Compute the next available `Transform path (N)` name given the set
 *  of existing names within the same pipeline. Pure — no DB access —
 *  so it's unit-testable. The caller hands us the names; we extract
 *  the highest matching number, +1, and emit the canonical form.
 *
 *  Names that don't match the canonical pattern are ignored (the
 *  pipeline can have user-renamed transform_paths; we don't reuse
 *  their numbers). */
export function nextTransformPathName(existingNames: string[]): string {
  let max = 0;
  for (const n of existingNames) {
    const m = TP_NAME_PATTERN.exec(n);
    if (!m) continue;
    const num = parseInt(m[1], 10);
    if (Number.isFinite(num) && num > max) max = num;
  }
  return `Transform path (${max + 1})`;
}

// ─────────────────────────────────────────────── applyTransformPath

const STATEMENT_TIMEOUT_MS = parseInt(
  process.env.PIPELINE_RUNTIME_TIMEOUT_MS || '60000',
  10,
);

interface TransformPathRow {
  id: string;
  workspace_id: string;
  project_id: string;
  pipeline_id: string;
  source_dataset_id: string;
  output_dataset_id: string | null;
  name: string;
  status: 'pending' | 'running' | 'success' | 'error';
  created_by: string | null;
}

interface SourceDatasetRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  schema: SchemaColumn[] | null;
  /** El tier del medallón del source. Se lee porque el output lo HEREDA: derivar
   *  limpia o transforma, no cambia la capa. No se leía, y por eso dos transform
   *  paths de `bronze_clientes` viven en producción con `tier=null`. */
  tier: DatasetTier | null;
}

/**
 * Las columnas de `SourceDatasetRow`, en un solo sitio.
 *
 * `client.query<SourceDatasetRow>(…)` es un CAST, no una comprobación: si un
 * `SELECT` deja de pedir una columna, TypeScript no se entera y el campo llega
 * `undefined`. Con `tier` eso es especialmente traicionero — `tierOrNull(undefined)`
 * devuelve `null`, que es un valor **legítimo** (= sin capa), así que la regresión
 * no daría error: reaparecería el mismo fallo silencioso que I·2a acaba de arreglar.
 * Con la lista aquí, quitar una columna exige tocar el sitio que está pegado al tipo.
 */
const SOURCE_DATASET_COLUMNS = 'id, workspace_id, project_id, file_id, schema, tier';

export interface ApplyTransformPathInput {
  workspaceId: string;
  /** User who triggered the Apply — written to `applied_by` and the
   *  Phase 7 ProblemReport rows. */
  appliedBy: string;
  transformPathId: string;
  /** The widget stack that should be applied + persisted as the new
   *  `widget_snapshot`. Atomic: snapshot save + materialisation
   *  succeed or fail together. */
  widgets: WidgetState[];
  /** Propagated computation mode for this transform_path (from the
   *  canvas — `propagateReadModes`). 'incremental' makes the apply
   *  read only the source delta and APPEND it; 'snapshot' (default,
   *  and the safe fallback) truncates + rebuilds. The substrate gate
   *  still downgrades incremental to snapshot when the source's new
   *  transactions aren't append-only. */
  readMode?: ReadMode;
}

export interface ApplyTransformPathResult {
  transformPathId: string;
  /** 'success' when the chain compiled + materialised; 'error' when
   *  authoring errors (compile failures, schema drift, capability
   *  gaps) blocked materialisation. The row stays persisted in either
   *  case so the canvas always has an artefact to render. */
  status: 'success' | 'error';
  /** Always non-null — the output dataset is created/resolved in
   *  Phase A before any compile work, so even an errored apply
   *  exposes a (possibly empty) downstream target. */
  outputDatasetId: string;
  rowCount: number;
  outputSchema: SchemaColumn[];
  columnCount: number;
  /** Set only on `status === 'error'`. Verbatim message — frontend
   *  uses it as the canvas-node red-border tooltip. */
  errorMessage?: string;
}

/** Run the Apply flow for a transform_path: compile the stack against
 *  the source dataset's schema, materialise the chain into the
 *  transform_path's output dataset (creating it on first Apply,
 *  truncating + re-inserting on subsequent Applies), and update the
 *  transform_paths row's status / counts / output_schema atomically.
 *
 *  On any failure the main tx rolls back; a separate post-rollback tx
 *  marks the transform_path as `'error'` with the offending message
 *  so the canvas chip ("Schema error" in the screenshot) reflects
 *  reality. ProblemReports are persisted best-effort regardless of
 *  outcome (Phase 7 traceability). */
export async function applyTransformPath(
  input: ApplyTransformPathInput,
): Promise<ApplyTransformPathResult> {
  const { workspaceId, appliedBy, transformPathId, widgets } = input;

  const pool = getRuntimePool();
  const client = await pool.connect();

  let compiledProblems: ProblemReport[] = [];
  let materializedDatasetId: string | null = null;
  let pipelineIdForProblems: string | null = null;
  let outcome: 'success' | 'error' = 'success';
  let errorMsg: string | null = null;

  try {
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}ms'`);

      // 1. Lock the transform_path row so concurrent applies queue
      //    instead of clobbering each other. Throws (→ outer 4xx) if
      //    the row is missing or cross-workspace — these are
      //    infrastructure-level failures, not authoring errors.
      const tpRes = await client.query<TransformPathRow>(
        `SELECT id, workspace_id, project_id, pipeline_id, source_dataset_id,
                output_dataset_id, name, status, created_by
           FROM transform_paths
          WHERE id = $1
          FOR UPDATE`,
        [transformPathId],
      );
      const tp = tpRes.rows[0];
      if (!tp) throw new Error('Transform path not found');
      if (tp.workspace_id !== workspaceId) {
        throw new Error('Transform path does not belong to this workspace');
      }
      pipelineIdForProblems = tp.pipeline_id;

      // 2. Load the source dataset — needed for its schema (used to
      //    project JSONB → typed columns) and project_id (used when
      //    creating the output dataset on first Apply).
      const dsRes = await client.query<SourceDatasetRow>(
        `SELECT ${SOURCE_DATASET_COLUMNS}
           FROM datasets
          WHERE id = $1`,
        [tp.source_dataset_id],
      );
      const sourceDataset = dsRes.rows[0];
      if (!sourceDataset) throw new Error('Source dataset not found');
      if (sourceDataset.workspace_id !== workspaceId) {
        throw new Error('Source dataset does not belong to this workspace');
      }
      const inputSchema = sourceDataset.schema ?? [];

      // 3. Resolve output dataset ALWAYS (Phase A) — create on first
      //    Apply with empty seed schema; reuse on re-Apply. This is the
      //    "empty datasets always" policy mirrored from Split: the
      //    canvas keeps its output handle wired whether the spec
      //    compiles or not.
      let outputDatasetId = tp.output_dataset_id;
      if (!outputDatasetId) {
        outputDatasetId = await createTransformOutputDataset(
          client, tp, sourceDataset, [], appliedBy,
        );
        await client.query(
          `UPDATE transform_paths SET output_dataset_id = $1 WHERE id = $2`,
          [outputDatasetId, transformPathId],
        );
      }
      materializedDatasetId = outputDatasetId;

      // Serialize concurrent writes to this output dataset (P0.4) — covers the
      // Phase-B DELETE + INSERT below (same tx). One lock per Apply → deadlock-free.
      await lockDatasetForWrite(client, outputDatasetId);

      // Mark running so canvas reflects in-flight state if it polls
      // mid-apply.
      await client.query(
        `UPDATE transform_paths SET status = 'running' WHERE id = $1`,
        [transformPathId],
      );

      // 4. Phase B — compile + materialise inside a SAVEPOINT.
      //    Failures here roll back only the materialise work (the
      //    DELETE of previous rows + schema update + new INSERTs). The
      //    output dataset itself (created above) stays committed at
      //    the end so the canvas always has an artefact to render
      //    (in 'error' state when Phase B failed).
      await client.query('SAVEPOINT materialise');

      let phaseBError: string | null = null;
      let outputSchema: SchemaColumn[] = [];
      let rowCount = 0;
      // Hoisted out of the inner try so the per-widget compile errors
      // survive the catch and reach the widget_snapshot enrichment
      // below. Map<widgetId, message> — empty on success, populated on
      // compile failure with the first error per widget.
      let compileErrorsByWidget = new Map<string, string>();

      try {
        if (inputSchema.length === 0) {
          throw new Error('Source dataset has no schema — nothing to project');
        }
        const widgetsToRun = widgets.filter((w) => w.applied);
        if (widgetsToRun.length === 0) {
          throw new Error('At least one widget must be applied to materialise the transform path');
        }

        const capabilities = await getRuntimeCapabilities();
        const compiled = compileStack(widgetsToRun, '__source__', inputSchema, { capabilities });
        compiledProblems = compiled.problems;
        compileErrorsByWidget = compiled.compileErrors;

        if (compiled.compileErrors.size > 0) {
          const first = compiled.compileErrors.values().next().value as string;
          const count = compiled.compileErrors.size;
          throw new Error(
            `${count} compile error${count === 1 ? '' : 's'}. First: ${first}`,
          );
        }
        outputSchema = compiled.outputSchema;

        // ── Resolve the build strategy: incremental delta-append vs
        //    full snapshot rebuild. Requested mode comes from the canvas
        //    propagation; the per-build gate downgrades to snapshot
        //    unless EVERY source transaction since the watermark is an
        //    append (a SNAPSHOT rewrite in the window can't be appended).
        //    `buildStart` is the delta window's upper bound — bounding
        //    by it makes the read race-safe (commits during the build
        //    land in the NEXT window, never half-read here).
        const buildStart = new Date().toISOString();
        let watermarkLow = watermarkLowerBound(null);
        let plan = planArtifactBuild('snapshot');
        if ((input.readMode ?? 'snapshot') === 'incremental') {
          const wmRes = await client.query<{ source_watermark: string | null }>(
            `SELECT source_watermark FROM datasets WHERE id = $1`,
            [outputDatasetId],
          );
          watermarkLow = watermarkLowerBound(wmRes.rows[0]?.source_watermark ?? null);
          const kindsRes = await client.query<{ type: string }>(
            `SELECT type FROM dataset_transactions_all
              WHERE dataset_id = $1 AND status = 'committed'
                AND committed_at > $2::timestamptz AND committed_at <= $3::timestamptz`,
            [tp.source_dataset_id, watermarkLow, buildStart],
          );
          // H6 · una escritura nativa en la ventana no deja filas en `dataset_rows`;
          // el delta las perdería para siempre → snapshot.
          const nativeRes = await client.query(
            nativeWritesInWindowSql('$1', '$2', '$3'),
            [tp.source_dataset_id, watermarkLow, buildStart],
          );
          plan = planArtifactBuild(
            windowAllowsDelta(kindsRes.rows.map((r) => r.type), nativeRes.rows.length > 0)
              ? 'incremental'
              : 'snapshot',
          );
        }
        const isDelta = plan.strategy === 'append-delta';

        // Snapshot truncates + replaces; append-delta keeps existing rows
        // and appends only the new ones. Both inside the SAVEPOINT.
        if (plan.truncate) {
          await client.query(`DELETE FROM dataset_rows WHERE dataset_id = $1`, [outputDatasetId]);
        }
        await client.query(
          `UPDATE datasets SET schema = $1::jsonb, column_count = $2 WHERE id = $3`,
          [JSON.stringify(outputSchema), outputSchema.length, outputDatasetId],
        );

        // Emit a real transaction (SNAPSHOT | APPEND) into the owned
        // pipeline registry so DOWNSTREAM artifacts can in turn delta off
        // this output. transaction_id stamps the rows we write this build.
        const txnId = randomUUID();
        await client.query(
          `INSERT INTO pipeline_build_transactions
             (id, dataset_id, workspace_id, type, status, committed_at)
           VALUES ($1, $2, $3, $4, 'committed', $5::timestamptz)`,
          [txnId, outputDatasetId, tp.workspace_id, plan.outputTxnType, buildStart],
        );

        // Source read: delta-windowed for incremental ($4=low, $5=high),
        // full scan for snapshot. On append, row_index continues from the
        // current max so new keys never collide with the existing rows
        // (the scalar subquery is an InitPlan — evaluated once).
        // LINCHPIN: fuente por la facade — snapshot resuelve PG (no-op) / hydrate
        // nativo; el camino delta se queda en PG (ventana del ledger PG).
        const { sourceTable } = await resolvePipelineSource(client, tp.source_dataset_id, workspaceId, { hasDelta: isDelta });
        const sourceCte = isDelta
          ? buildSourceCTE(inputSchema, { lowParam: '$4', highParam: '$5' }, { sourceTable })
          : buildSourceCTE(inputSchema, undefined, { sourceTable });
        const { ctes, finalSelect } = combineSourceWithChain(sourceCte, compiled.sql);
        const rowIndexBase = isDelta
          ? `(SELECT COALESCE(MAX(row_index), -1) + 1 FROM dataset_rows WHERE dataset_id = $2)`
          : '0';
        const fullSql =
          `WITH ${ctes}\n` +
          `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
          `SELECT $2::uuid, $3::uuid,\n` +
          `       (${rowIndexBase} + row_number() OVER () - 1)::int,\n` +
          `       to_jsonb(__final_rows__.*)\n` +
          `FROM (${finalSelect}) AS __final_rows__`;

        const insertParams = isDelta
          ? [tp.source_dataset_id, outputDatasetId, txnId, watermarkLow, buildStart]
          : [tp.source_dataset_id, outputDatasetId, txnId];
        // Route the WRITE through the write-seam. Default (defaultMode=pg) → the PG
        // INSERT. When THIS dataset is flipped to iceberg_native (canary, 2d.1b) →
        // direct the write to the trident via facade.write. replace-first: a native
        // output is snapshot-only for now (delta stays PG).
        const sink = await resolveDatasetRowSink('pipeline.output', outputDatasetId, { workspaceId });
        const rowsWritten = await sink.run<number>({
          postgres: async () => (await client.query(fullSql, insertParams)).rowCount ?? 0,
          iceberg: async () => {
            if (isDelta) {
              throw new Error(
                '[pipeline.output] native delta write not supported yet (full-rebuild-first) — a ' +
                  'native output must be snapshot. Pin this dataset to pg, or re-apply in snapshot mode.',
              );
            }
            return writeOutputToTrident(client, {
              datasetId: outputDatasetId,
              workspaceId,
              computeSql: `WITH ${ctes}\nSELECT to_jsonb(__final_rows__.*) AS data FROM (${finalSelect}) AS __final_rows__`,
              params: [tp.source_dataset_id],
              columns: outputSchema,
              writeMode: 'replace',
              sourceRefs: [{ datasetId: tp.source_dataset_id }],
            });
          },
        });

        // Stamp the txn's row_count + advance the watermark.
        await client.query(
          `UPDATE pipeline_build_transactions SET row_count = $1 WHERE id = $2`,
          [rowsWritten, txnId],
        );
        // Dataset total: a SNAPSHOT replaces the whole output → total = rows just
        // written (no recount, no read of dataset_rows) — so this stays correct
        // when the output goes iceberg_native (the count comes from the write's
        // CommitResult and dataset_rows is drained). A delta APPEND grows the
        // output → recount the PG total (delta is PG-only: a native output is
        // full-rebuild = snapshot).
        if (isDelta) {
          const totalRes = await client.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM dataset_rows WHERE dataset_id = $1`,
            [outputDatasetId],
          );
          rowCount = parseInt(totalRes.rows[0]?.n ?? '0', 10);
        } else {
          rowCount = rowsWritten;
        }
        await client.query(
          `UPDATE datasets SET row_count = $1, source_watermark = $2::timestamptz WHERE id = $3`,
          [rowCount, buildStart, outputDatasetId],
        );
      } catch (e) {
        phaseBError = e instanceof Error ? e.message : String(e);
      }

      // Enrich each widget with its per-widget compile error before
      // persisting widget_snapshot. The client sends widgets with
      // errorMessage:null (it doesn't know what failed yet) — the
      // server is the source of truth for which widget broke and why.
      // On success: compileErrorsByWidget is empty → all widgets land
      // with errorMessage:null (clearing previous errors).
      // On error:   each widget that the compiler flagged gets its
      // specific message; the rest land with errorMessage:null.
      const widgetsForSnapshot = widgets.map((w) => ({
        ...w,
        errorMessage: compileErrorsByWidget.get(w.id) ?? null,
      }));

      if (phaseBError) {
        await client.query('ROLLBACK TO SAVEPOINT materialise');
        await client.query(
          `UPDATE transform_paths
              SET status            = 'error',
                  widget_snapshot   = $1,
                  row_count         = 0,
                  error_message     = $2,
                  applied_at        = now(),
                  applied_by        = $3
            WHERE id = $4`,
          [JSON.stringify(widgetsForSnapshot), phaseBError, appliedBy, transformPathId],
        );
        outcome = 'error';
        errorMsg = phaseBError;
      } else {
        await client.query(
          `UPDATE transform_paths
              SET status            = 'success',
                  widget_snapshot   = $1,
                  output_schema     = $2,
                  column_count      = $3,
                  row_count         = $4,
                  error_message     = NULL,
                  applied_at        = now(),
                  applied_by        = $5
            WHERE id = $6`,
          [
            JSON.stringify(widgetsForSnapshot),
            JSON.stringify(outputSchema),
            outputSchema.length,
            rowCount,
            appliedBy,
            transformPathId,
          ],
        );
      }

      await client.query('COMMIT');

      return {
        transformPathId,
        status: phaseBError ? 'error' : 'success',
        outputDatasetId,
        rowCount,
        outputSchema,
        columnCount: outputSchema.length,
        errorMessage: phaseBError ?? undefined,
      };
    } catch (err) {
      outcome = 'error';
      errorMsg = err instanceof Error ? err.message : String(err);
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    } finally {
      client.release();
    }
  } finally {
    // Phase 7 — persist ProblemReports best-effort regardless of
    // outcome (compile errors are still telemetry-worthy).
    if (compiledProblems.length > 0 && pipelineIdForProblems) {
      persistProblems(pool, {
        workspaceId,
        pipelineId: pipelineIdForProblems,
        createdBy: appliedBy,
        datasetId: materializedDatasetId,
        problems: compiledProblems,
      }).catch((err) => {
        console.warn(
          '[applyTransformPath] persist problems failed:',
          err?.message ?? err,
        );
      });
    }
  }
}

/** First-apply output dataset creation for a transform_path. Extracted
 *  so the SAVEPOINT-based applyTransformPath can call it in Phase A
 *  (before any compile work) with an empty seed schema — the schema
 *  gets overwritten in Phase B once compile resolves the real shape. */
async function createTransformOutputDataset(
  client: PoolClient,
  tp: TransformPathRow,
  sourceDataset: SourceDatasetRow,
  seedSchema: SchemaColumn[],
  appliedBy: string,
): Promise<string> {
  const sourceFileRes = await client.query<{ parent_id: string | null }>(
    `SELECT parent_id FROM project_files WHERE id = $1`,
    [sourceDataset.file_id],
  );
  const sourceParent = sourceFileRes.rows[0]?.parent_id ?? null;
  const outputName = tp.name;

  // Fase D — la procedencia del source se propaga al output derivado (no se evapora).
  const provenance = await mergeUpstreamProvenance([{ datasetId: tp.source_dataset_id }]);

  // I·2a — por la PUERTA. Esto era una copia del cuerpo de `createDatasetArtifact`,
  // y la copia había envejecido: no estampaba el `tier`, así que un transform sobre
  // una tabla `bronze_` producía un output sin capa. Medido: 2 filas así en prod.
  const { datasetId } = await createDatasetArtifact(client, {
    workspaceId: tp.workspace_id,
    projectId: sourceDataset.project_id,
    createdBy: appliedBy,
    parentId: sourceParent,
    name: outputName,
    service: 'transform_path',
    metadata: {
      intermediate: true,
      service: 'transform_path',
      transform_path_id: tp.id,
      source_dataset_id: tp.source_dataset_id,
      ...(provenance ? { provenance } : {}),
    },
    schema: seedSchema,
    tier: inheritedTier([tierOrNull(sourceDataset.tier)]),
  });
  return datasetId;
}


// ═══════════════════════════════════════════════════════════════════
// applyJoinPath — runtime entry for join transform_paths
//
// Mirror of `applyTransformPath` for the dual-input case. Branch
// keyed off `source_dataset_right IS NOT NULL`. The widget_snapshot
// JSONB for a join carries a `JoinSpec` object (`{ kind: 'join',
// joinType, conditions, ... }`) instead of the `WidgetState[]` array
// used by single-source transforms.
//
// Why a separate function (vs branching inside applyTransformPath):
// the two paths differ in input shape (WidgetState[] vs JoinSpec),
// compile entry point (compileStack vs validateAndCompileJoin), CTE
// stitching (1 vs 2 source CTEs), and param positions. The
// orchestration around them (lock row, create-or-truncate output
// dataset, persist problems, error status) is duplicated for MVP
// clarity; shared helpers can be extracted in Fase 2 polish.
// ═══════════════════════════════════════════════════════════════════

export interface ApplyJoinPathInput {
  workspaceId: string;
  appliedBy: string;
  transformPathId: string;
  /** The JoinSpec to apply + persist as the new widget_snapshot. */
  spec: JoinSpec;
}

export interface ApplyJoinPathResult {
  transformPathId: string;
  /** 'success' when the join compiled + materialised; 'error' when
   *  authoring errors (validation, compile, cardinality blow-out)
   *  prevented materialisation. The row + output dataset stay
   *  persisted in either case so the canvas keeps the artefact. */
  status: 'success' | 'error';
  /** Always non-null — the output dataset is created/resolved in
   *  Phase A before any compile work, so even an errored apply
   *  exposes a (possibly empty) downstream target. */
  outputDatasetId: string;
  rowCount: number;
  outputSchema: SchemaColumn[];
  columnCount: number;
  /** Set only on `status === 'error'`. Verbatim message for the
   *  canvas-node red-border tooltip. */
  errorMessage?: string;
}

interface JoinTransformPathRow extends TransformPathRow {
  source_dataset_right: string | null;
}

export async function applyJoinPath(
  input: ApplyJoinPathInput,
): Promise<ApplyJoinPathResult> {
  const { workspaceId, appliedBy, transformPathId, spec } = input;

  // Pre-flight: don't open a tx for a structurally broken spec.
  if (!spec || typeof spec !== 'object' || spec.kind !== JOIN_SPEC_KIND) {
    throw new Error('Invalid join spec');
  }

  const pool = getRuntimePool();
  const client = await pool.connect();

  let compiledProblems: ProblemReport[] = [];
  let materializedDatasetId: string | null = null;
  let pipelineIdForProblems: string | null = null;
  let outcome: 'success' | 'error' = 'success';
  let errorMsg: string | null = null;

  try {
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}ms'`);

      // 1. Lock the join transform_path row. Includes source_dataset_right
      //    so we can reject if someone calls applyJoinPath on a regular
      //    single-source transform_path. Failures here throw (→ outer
      //    4xx) — they're infrastructure-level, not authoring errors.
      const tpRes = await client.query<JoinTransformPathRow>(
        `SELECT id, workspace_id, project_id, pipeline_id,
                source_dataset_id, source_dataset_right,
                output_dataset_id, name, status, created_by
           FROM transform_paths
          WHERE id = $1
          FOR UPDATE`,
        [transformPathId],
      );
      const tp = tpRes.rows[0];
      if (!tp) throw new Error('Transform path not found');
      if (tp.workspace_id !== workspaceId) {
        throw new Error('Transform path does not belong to this workspace');
      }
      if (!tp.source_dataset_right) {
        throw new Error('Transform path has no right source — not a join');
      }
      pipelineIdForProblems = tp.pipeline_id;

      // 2. Load both source datasets in a single query. Their schemas
      //    drive both the source CTEs and the join compile gate.
      const dsRes = await client.query<SourceDatasetRow>(
        `SELECT ${SOURCE_DATASET_COLUMNS}
           FROM datasets
          WHERE id = ANY($1::uuid[])`,
        [[tp.source_dataset_id, tp.source_dataset_right]],
      );
      const leftDs  = dsRes.rows.find((r) => r.id === tp.source_dataset_id);
      const rightDs = dsRes.rows.find((r) => r.id === tp.source_dataset_right);
      if (!leftDs)  throw new Error('Left source dataset not found');
      if (!rightDs) throw new Error('Right source dataset not found');
      if (leftDs.workspace_id  !== workspaceId) throw new Error('Left source dataset does not belong to this workspace');
      if (rightDs.workspace_id !== workspaceId) throw new Error('Right source dataset does not belong to this workspace');

      const leftSchema  = leftDs.schema ?? [];
      const rightSchema = rightDs.schema ?? [];

      // 3. Resolve output dataset ALWAYS (Phase A) — empty seed schema.
      //    Re-apply truncates inside the SAVEPOINT below.
      let outputDatasetId = tp.output_dataset_id;
      if (!outputDatasetId) {
        outputDatasetId = await createJoinOutputDataset(
          client, tp, leftDs, rightDs, spec, [], appliedBy,
        );
        await client.query(
          `UPDATE transform_paths SET output_dataset_id = $1 WHERE id = $2`,
          [outputDatasetId, transformPathId],
        );
      }
      materializedDatasetId = outputDatasetId;

      // Serialize concurrent writes to this output dataset (P0.4).
      await lockDatasetForWrite(client, outputDatasetId);

      await client.query(
        `UPDATE transform_paths SET status = 'running' WHERE id = $1`,
        [transformPathId],
      );

      // 4. Phase B — validate + compile + materialise inside a SAVEPOINT.
      await client.query('SAVEPOINT materialise');

      let phaseBError: string | null = null;
      let outputSchema: SchemaColumn[] = [];
      let rowCount = 0;

      try {
        if (leftSchema.length === 0)  throw new Error('Left source dataset has no schema');
        if (rightSchema.length === 0) throw new Error('Right source dataset has no schema');

        // 4a. Cross-join cardinality pre-flight.
        if (spec.joinType === 'cross') {
          // Cardinality from datasets.row_count — the canonical, source-agnostic
          // count maintained by BOTH the PG and native write paths — NOT count(*)
          // over dataset_rows, which reads 0 for a native source (drained, e.g. a
          // manual.table output) and would silently disable this guard.
          const countRes = await client.query<{ id: string; row_count: number | null }>(
            `SELECT id, row_count FROM datasets WHERE id = ANY($1::uuid[])`,
            [[tp.source_dataset_id, tp.source_dataset_right]],
          );
          const counts = new Map<string, number>(
            countRes.rows.map((r) => [r.id, Number(r.row_count ?? 0)]),
          );
          const leftCount  = counts.get(tp.source_dataset_id) ?? 0;
          const rightCount = counts.get(tp.source_dataset_right) ?? 0;
          const estimated = leftCount * rightCount;
          if (estimated > JOIN_MAX_OUTPUT_ROWS) {
            const problem: ProblemReport = {
              widgetId: JOIN_WIDGET_ID,
              severity: 'error',
              dimension: 'runtime-fallback',
              code: 'JOIN_CARDINALITY_EXCEEDED',
              message: `Cross join would produce ${estimated.toLocaleString()} rows (${leftCount.toLocaleString()} × ${rightCount.toLocaleString()}), which exceeds the limit of ${JOIN_MAX_OUTPUT_ROWS.toLocaleString()}.`,
              actionable: 'Filter the inputs upstream, or switch to an inner / left / outer join with a match condition.',
              context: {
                joinType: 'cross',
                leftCount, rightCount, estimated,
                maxOutputRows: JOIN_MAX_OUTPUT_ROWS,
              },
            };
            compiledProblems = [problem];
            throw new Error(problem.message);
          }
        }

        // 4b. Validate + compile.
        const compiled = validateAndCompileJoin(
          spec,
          { ref: JOIN_LEFT_CTE,  schema: leftSchema },
          { ref: JOIN_RIGHT_CTE, schema: rightSchema },
          { maxOutputRows: JOIN_MAX_OUTPUT_ROWS },
        );
        compiledProblems = compiled.problems;

        const errors = compiled.problems.filter((p) => p.severity === 'error');
        if (errors.length > 0) {
          const first = errors[0];
          throw new Error(
            errors.length === 1
              ? first.message
              : `${errors.length} compile errors. First: ${first.message}`,
          );
        }
        outputSchema = compiled.outputSchema;

        // Truncate previous + refresh schema (inside savepoint).
        await client.query(
          `DELETE FROM dataset_rows WHERE dataset_id = $1`,
          [outputDatasetId],
        );
        await client.query(
          `UPDATE datasets SET schema = $1::jsonb, column_count = $2 WHERE id = $3`,
          [JSON.stringify(outputSchema), outputSchema.length, outputDatasetId],
        );

        // Materialise. See Transform path for the transaction_id
        // rationale — same pattern (generated per apply, no FK).
        // LINCHPIN: ambas fuentes por la facade — cada una PG no-op / hydrate nativo,
        // independientes (una puede ser temp y la otra dataset_rows).
        const txnId = randomUUID();
        const { sourceTable: leftTable } = await resolvePipelineSource(client, tp.source_dataset_id, workspaceId);
        const { sourceTable: rightTable } = await resolvePipelineSource(client, tp.source_dataset_right, workspaceId);
        const leftCte  = buildNamedSourceCTE(JOIN_LEFT_CTE,  leftSchema,  1, undefined, { sourceTable: leftTable });
        const rightCte = buildNamedSourceCTE(JOIN_RIGHT_CTE, rightSchema, 2, undefined, { sourceTable: rightTable });
        const fullSql =
          `WITH ${leftCte},\n${rightCte}\n` +
          `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
          `SELECT $3::uuid, $4::uuid,\n` +
          `       (row_number() OVER () - 1)::int,\n` +
          `       to_jsonb(__final_rows__.*)\n` +
          `FROM (${compiled.sql}) AS __final_rows__`;

        // Route the WRITE through the write-seam. Default → PG INSERT; iceberg flip →
        // the trident (join is always full replace — no delta). replace-first.
        const joinSink = await resolveDatasetRowSink('pipeline.output', outputDatasetId, { workspaceId });
        rowCount = await joinSink.run<number>({
          postgres: async () =>
            (await client.query(fullSql, [
              tp.source_dataset_id,
              tp.source_dataset_right,
              outputDatasetId,
              txnId,
            ])).rowCount ?? 0,
          iceberg: async () =>
            writeOutputToTrident(client, {
              datasetId: outputDatasetId,
              workspaceId,
              computeSql: `WITH ${leftCte},\n${rightCte}\nSELECT to_jsonb(__final_rows__.*) AS data FROM (${compiled.sql}) AS __final_rows__`,
              params: [tp.source_dataset_id, tp.source_dataset_right],
              columns: outputSchema,
              writeMode: 'replace',
              sourceRefs: [
                { datasetId: tp.source_dataset_id },
                ...(tp.source_dataset_right ? [{ datasetId: tp.source_dataset_right }] : []),
              ],
            }),
        });

        // Cross-join LIMIT(N+1) backstop — surface truncation as a warning.
        if (spec.joinType === 'cross' && rowCount > JOIN_MAX_OUTPUT_ROWS) {
          compiledProblems = [
            ...compiledProblems,
            {
              widgetId: JOIN_WIDGET_ID,
              severity: 'warning',
              dimension: 'runtime-fallback',
              code: 'JOIN_RESULT_TRUNCATED',
              message: `Cross join output was truncated to ${JOIN_MAX_OUTPUT_ROWS.toLocaleString()} rows. Inputs grew between the pre-flight estimate and execution.`,
              actionable: 'Re-apply once the inputs stabilise, or filter them upstream to land within the budget.',
              context: {
                joinType: 'cross',
                materialised: rowCount,
                maxOutputRows: JOIN_MAX_OUTPUT_ROWS,
              },
            },
          ];
        }

        await client.query(
          `UPDATE datasets SET row_count = $1 WHERE id = $2`,
          [rowCount, outputDatasetId],
        );
      } catch (e) {
        phaseBError = e instanceof Error ? e.message : String(e);
      }

      if (phaseBError) {
        await client.query('ROLLBACK TO SAVEPOINT materialise');
        await client.query(
          `UPDATE transform_paths
              SET status            = 'error',
                  widget_snapshot   = $1,
                  row_count         = 0,
                  error_message     = $2,
                  applied_at        = now(),
                  applied_by        = $3
            WHERE id = $4`,
          [JSON.stringify(spec), phaseBError, appliedBy, transformPathId],
        );
        outcome = 'error';
        errorMsg = phaseBError;
      } else {
        await client.query(
          `UPDATE transform_paths
              SET status            = 'success',
                  widget_snapshot   = $1,
                  output_schema     = $2,
                  column_count      = $3,
                  row_count         = $4,
                  error_message     = NULL,
                  applied_at        = now(),
                  applied_by        = $5
            WHERE id = $6`,
          [
            JSON.stringify(spec),
            JSON.stringify(outputSchema),
            outputSchema.length,
            rowCount,
            appliedBy,
            transformPathId,
          ],
        );
      }

      await client.query('COMMIT');

      return {
        transformPathId,
        status: phaseBError ? 'error' : 'success',
        outputDatasetId,
        rowCount,
        outputSchema,
        columnCount: outputSchema.length,
        errorMessage: phaseBError ?? undefined,
      };
    } catch (err) {
      outcome = 'error';
      errorMsg = err instanceof Error ? err.message : String(err);
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    } finally {
      client.release();
    }
  } finally {
    if (compiledProblems.length > 0 && pipelineIdForProblems) {
      persistProblems(pool, {
        workspaceId,
        pipelineId: pipelineIdForProblems,
        createdBy: appliedBy,
        datasetId: materializedDatasetId,
        problems: compiledProblems,
      }).catch((err) => {
        console.warn(
          '[applyJoinPath] persist problems failed:',
          err?.message ?? err,
        );
      });
    }
  }
}

/** First-apply output dataset creation for a join transform_path.
 *  Extracted so Phase A can run BEFORE the compile / materialise
 *  SAVEPOINT block — `seedSchema` is `[]` from Phase A; the schema gets
 *  overwritten inside the SAVEPOINT once compile resolves it. */
async function createJoinOutputDataset(
  client: PoolClient,
  tp: JoinTransformPathRow,
  leftDs: SourceDatasetRow,
  /** I·2a — el lado DERECHO. Hacía falta y no llegaba: la procedencia ya se
   *  fusionaba de los dos lados (con los ids de `tp`), pero el `tier` se hereda del
   *  ROW, y sólo entraba el izquierdo. La asimetría era el drift en estado puro:
   *  la procedencia se actualizó a dos fuentes y la firma se quedó en una. */
  rightDs: SourceDatasetRow | undefined,
  spec: JoinSpec,
  seedSchema: SchemaColumn[],
  appliedBy: string,
): Promise<string> {
  const sourceFileRes = await client.query<{ parent_id: string | null }>(
    `SELECT parent_id FROM project_files WHERE id = $1`,
    [leftDs.file_id],
  );
  const sourceParent = sourceFileRes.rows[0]?.parent_id ?? null;
  const outputName = tp.name;

  // Fase D — un join deriva de DOS sources; su procedencia es la UNIÓN de ambas
  // (counterparty/edc/upstream de cualquiera de los lados se propaga al output).
  const provenance = await mergeUpstreamProvenance([
    { datasetId: tp.source_dataset_id },
    ...(tp.source_dataset_right ? [{ datasetId: tp.source_dataset_right }] : []),
  ]);

  // I·2a — por la PUERTA. El tier del join es el MÁS ALTO de los dos lados
  // (`inheritedTier` toma el máximo del rank): unir bronze con gold no degrada el
  // resultado a bronze, y unir dos untiered no inventa capa.
  const { datasetId } = await createDatasetArtifact(client, {
    workspaceId: tp.workspace_id,
    projectId: leftDs.project_id,
    createdBy: appliedBy,
    parentId: sourceParent,
    name: outputName,
    service: 'transform_path',
    metadata: {
      intermediate: true,
      service: 'transform_path',
      transform_path_id: tp.id,
      source_dataset_id: tp.source_dataset_id,
      source_dataset_right: tp.source_dataset_right,
      join_type: spec.joinType,
      ...(provenance ? { provenance } : {}),
    },
    schema: seedSchema,
    tier: inheritedTier([tierOrNull(leftDs.tier), tierOrNull(rightDs?.tier)]),
  });
  return datasetId;
}


// ═══════════════════════════════════════════════════════════════════
// applySplitPath — runtime entry for split transform_paths
//
// A Split is persisted as TWO sibling transform_paths rows that share
// the same `widget_snapshot` (SplitSpec) and differ only by their
// `output_branch` ('matched' / 'unmatched'). Both rows are created,
// applied, and updated atomically — the user never sees a half-applied
// pair.
//
// Pair lifecycle:
//   - First Apply: insert both rows + create both output datasets +
//     materialise both branches in a single tx.
//   - Re-Apply:    look up the pair via (pipeline, source, branch)
//     unique index → lock both rows → truncate both output datasets →
//     re-materialise → update both rows.
//
// SQL materialisation strategy: ONE combined statement with data-
// modifying CTEs. The source CTE is built once and consumed by both
// INSERTs; both data-modifying CTEs use the same Postgres snapshot,
// so the partition is exhaustive at the moment the statement runs
// (no chance of a row landing in both or neither due to race).
// ═══════════════════════════════════════════════════════════════════

export interface ApplySplitPathInput {
  workspaceId: string;
  appliedBy: string;
  pipelineId: string;
  sourceDatasetId: string;
  /** The SplitSpec to apply + persist as widget_snapshot on both
   *  branch rows. */
  spec: SplitSpec;
  /** Base name for newly-created pair rows. Ignored when the pair
   *  already exists (existing names preserved on re-apply). Defaults
   *  to an auto-numbered "Split (N)" derived from sibling pipeline
   *  rows. */
  baseName?: string;
}

export interface SplitBranchResult {
  branch: SplitOutputBranch;
  transformPathId: string;
  outputDatasetId: string;
  rowCount: number;
}

export interface ApplySplitPathResult {
  /** 'success' when both branches materialised; 'error' when the spec
   *  had compile / authoring issues (pair + empty outputs still
   *  persisted so the canvas has an artefact to render). */
  status: 'success' | 'error';
  matched: SplitBranchResult;
  unmatched: SplitBranchResult;
  /** Shared output schema for both branches. On 'success': the
   *  compiled schema (identical to input since Split is shape-
   *  preserving). On 'error': the source schema as a placeholder so
   *  downstream nodes still see the columns. */
  outputSchema: SchemaColumn[];
  /** Set only on `status === 'error'`. The first compile error or the
   *  materialise failure surfaced verbatim — frontend uses it as the
   *  red-border tooltip on the canvas node. */
  errorMessage?: string;
}

interface SplitTransformPathRow {
  id: string;
  workspace_id: string;
  project_id: string;
  pipeline_id: string;
  source_dataset_id: string;
  output_dataset_id: string | null;
  output_branch: SplitOutputBranch | null;
  name: string;
  status: 'pending' | 'running' | 'success' | 'error';
}

const SPLIT_NAME_PATTERN = /^Split \((\d+)\)$/;

function nextSplitName(existingNames: string[]): string {
  let max = 0;
  for (const n of existingNames) {
    const m = SPLIT_NAME_PATTERN.exec(n);
    if (!m) continue;
    const num = parseInt(m[1], 10);
    if (Number.isFinite(num) && num > max) max = num;
  }
  return `Split (${max + 1})`;
}

export async function applySplitPath(
  input: ApplySplitPathInput,
): Promise<ApplySplitPathResult> {
  const { workspaceId, appliedBy, pipelineId, sourceDatasetId, spec } = input;

  // Pre-flight: don't open a tx for a structurally broken spec.
  if (!spec || typeof spec !== 'object' || spec.kind !== SPLIT_SPEC_KIND) {
    throw new Error('Invalid split spec');
  }

  const pool = getRuntimePool();
  const client = await pool.connect();

  let compiledProblems: ProblemReport[] = [];
  let materializedIds: string[] = [];
  let pipelineIdForProblems: string | null = pipelineId;
  let outcome: 'success' | 'error' = 'success';
  let errorMsg: string | null = null;
  let pairIdsForErrorMark: string[] = [];

  try {
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}ms'`);

      // 1. Lock + find existing pair. The unique partial index on
      //    (pipeline_id, source_dataset_id, output_branch) guarantees
      //    at most one row per branch — this SELECT either returns 0
      //    (first apply) or 2 (re-apply); 1 indicates schema-inconsistent
      //    state from a partial earlier failure and we treat it as an
      //    error rather than silently re-create.
      const pairRes = await client.query<SplitTransformPathRow>(
        `SELECT id, workspace_id, project_id, pipeline_id,
                source_dataset_id, output_dataset_id, output_branch,
                name, status
           FROM transform_paths
          WHERE pipeline_id = $1
            AND source_dataset_id = $2
            AND output_branch IS NOT NULL
          ORDER BY output_branch
          FOR UPDATE`,
        [pipelineId, sourceDatasetId],
      );

      let matched: SplitTransformPathRow | null = null;
      let unmatched: SplitTransformPathRow | null = null;
      for (const row of pairRes.rows) {
        if (row.output_branch === 'matched')   matched = row;
        if (row.output_branch === 'unmatched') unmatched = row;
        if (row.workspace_id !== workspaceId) {
          throw new Error('Split pair does not belong to this workspace');
        }
      }

      // 2. Create the pair on first apply. Use the source dataset's
      //    project to inherit the right workspace + project context.
      //    Names are auto-derived from sibling pipeline rows so the
      //    canvas chip stays sensible.
      //
      //    Files-tab citizenship: each transform_paths row is a
      //    satellite of a `project_files` entry nested under the
      //    pipeline's own file. Same two-step INSERT pattern as the
      //    regular transform_paths POST endpoint — without it the
      //    `file_id NOT NULL` constraint rejects the row.
      if (!matched && !unmatched) {
        const sourceCheck = await client.query<{ workspace_id: string; project_id: string }>(
          `SELECT workspace_id, project_id FROM datasets WHERE id = $1`,
          [sourceDatasetId],
        );
        if (sourceCheck.rows.length === 0) {
          throw new Error('Source dataset not found');
        }
        const sourceProj = sourceCheck.rows[0];
        if (sourceProj.workspace_id !== workspaceId) {
          throw new Error('Source dataset does not belong to this workspace');
        }

        const pipelineCheck = await client.query<{ file_id: string }>(
          `SELECT file_id FROM pipelines WHERE id = $1`,
          [pipelineId],
        );
        if (pipelineCheck.rows.length === 0 || !pipelineCheck.rows[0].file_id) {
          throw new Error('Pipeline file not found');
        }
        const pipelineFileId = pipelineCheck.rows[0].file_id;

        const existingNamesRes = await client.query<{ name: string }>(
          `SELECT name FROM transform_paths WHERE pipeline_id = $1`,
          [pipelineId],
        );
        const baseName =
          (input.baseName && input.baseName.trim()) ||
          nextSplitName(existingNamesRes.rows.map((r) => r.name));

        const branches: SplitOutputBranch[] = ['matched', 'unmatched'];
        const inserted: SplitTransformPathRow[] = [];
        for (const branch of branches) {
          // Per-branch project_files + transform_paths rows. Names are
          // branch-suffixed (`Split (1) — matched`, `Split (1) — unmatched`)
          // because the table carries a UNIQUE constraint on
          // (pipeline_id, name) and both branches live under the same
          // pipeline. The canvas chip displays a generic "Split" label
          // for the pair so the suffix never reaches the user inside
          // the editor; only the Files tab shows the disambiguated
          // names, which is the right place for that distinction.
          const branchName = `${baseName} — ${branch}`;

          const fileRes = await client.query<{ id: string }>(
            `INSERT INTO project_files
               (project_id, workspace_id, created_by, parent_id, name, type, source_id, metadata)
             VALUES ($1, $2, $3, $4, $5, 'transform_path', '', $6::jsonb)
             RETURNING id`,
            [
              sourceProj.project_id,
              workspaceId,
              appliedBy,
              pipelineFileId,
              branchName,
              JSON.stringify({
                intermediate: true,
                service: 'transform_path',
                pipeline_id: pipelineId,
                source_dataset_id: sourceDatasetId,
                output_branch: branch,
              }),
            ],
          );
          const fileId = fileRes.rows[0].id;

          const res = await client.query<SplitTransformPathRow>(
            `INSERT INTO transform_paths
               (workspace_id, project_id, file_id, pipeline_id, source_dataset_id,
                output_branch, name, status, created_by, widget_snapshot)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9)
             RETURNING id, workspace_id, project_id, pipeline_id,
                       source_dataset_id, output_dataset_id, output_branch,
                       name, status`,
            [
              workspaceId,
              sourceProj.project_id,
              fileId,
              pipelineId,
              sourceDatasetId,
              branch,
              branchName,
              appliedBy,
              JSON.stringify(spec),
            ],
          );
          inserted.push(res.rows[0]);
        }
        matched   = inserted.find((r) => r.output_branch === 'matched')!;
        unmatched = inserted.find((r) => r.output_branch === 'unmatched')!;
      } else if (!matched || !unmatched) {
        // Schema-inconsistent state — exactly one branch exists. Refuse
        // to auto-heal; the user (or a maintenance script) needs to
        // resolve it explicitly.
        throw new Error(
          'Inconsistent Split pair: only one output_branch row exists. ' +
          'Delete it and re-apply to recreate the pair.',
        );
      }
      pairIdsForErrorMark = [matched.id, unmatched.id];

      // 3. Mark both as running so the canvas reflects in-flight state.
      await client.query(
        `UPDATE transform_paths SET status = 'running' WHERE id = ANY($1::uuid[])`,
        [pairIdsForErrorMark],
      );

      // 4. Load source dataset (schema may be empty — that's an
      //    authoring error surfaced below, not a hard throw).
      const dsRes = await client.query<SourceDatasetRow>(
        `SELECT ${SOURCE_DATASET_COLUMNS}
           FROM datasets
          WHERE id = $1`,
        [sourceDatasetId],
      );
      const sourceDataset = dsRes.rows[0];
      if (!sourceDataset) throw new Error('Source dataset not found');
      if (sourceDataset.workspace_id !== workspaceId) {
        throw new Error('Source dataset does not belong to this workspace');
      }
      const sourceSchema = sourceDataset.schema ?? [];

      // 5. Resolve both output datasets ALWAYS — before compile, with
      //    an empty seed schema. Splits DO preserve the input shape at
      //    runtime, but the canonical "input shape" is whatever the
      //    upstream produces at apply-time — caching the source's
      //    current schema as the seed makes the output dataset look
      //    populated even when the Split itself has never successfully
      //    applied (Phase B may still fail). That left downstream
      //    editors reading the seed and showing phantom columns that
      //    do not yet exist in the materialised partition.
      //    Aligning with the Transform / Join contract: empty seed,
      //    overwritten by `compiledOutputSchema` once Phase B succeeds.
      const matchedDsId = await resolveSplitOutputDataset(
        client, matched, sourceDataset, [], appliedBy, 'matched',
      );
      const unmatchedDsId = await resolveSplitOutputDataset(
        client, unmatched, sourceDataset, [], appliedBy, 'unmatched',
      );
      materializedIds = [matchedDsId, unmatchedDsId];

      // Serialize concurrent writes to BOTH split outputs (P0.4). Sorted-order
      // acquisition (lockDatasetsForWrite) keeps the two-lock case deadlock-free.
      await lockDatasetsForWrite(client, [matchedDsId, unmatchedDsId]);

      // Wire output_dataset_id onto the pair now so downstream
      // canvas-side lookups resolve even in the error path below.
      await client.query(
        `UPDATE transform_paths
            SET output_dataset_id = CASE WHEN id = $1 THEN $2::uuid ELSE $3::uuid END
          WHERE id = ANY($4::uuid[])`,
        [matched.id, matchedDsId, unmatchedDsId, pairIdsForErrorMark],
      );

      // 6. Phase B: validate + compile + materialise inside a SAVEPOINT.
      //    Failures here roll back only the materialise work — the pair
      //    + outputs stay committed at the end so the canvas always has
      //    an artefact to render (in 'error' state, with the message).
      //    This is the unified apply contract: server is the source of
      //    truth for status, frontend trusts it.
      await client.query('SAVEPOINT materialise');

      let phaseBError: string | null = null;
      let compiledOutputSchema: SchemaColumn[] = sourceSchema;
      let matchedCount = 0;
      let unmatchedCount = 0;
      let matchedSql = '';
      let unmatchedSql = '';

      try {
        if (sourceSchema.length === 0) {
          throw new Error('Source dataset has no schema — nothing to partition');
        }
        const compiled = validateAndCompileSplit(spec, { schema: sourceSchema });
        compiledProblems = compiled.problems;
        const errors = compiled.problems.filter((p) => p.severity === 'error');
        if (errors.length > 0) {
          throw new Error(
            errors.length === 1
              ? errors[0].message
              : `${errors.length} compile errors. First: ${errors[0].message}`,
          );
        }
        compiledOutputSchema = compiled.outputSchema;
        matchedSql   = compiled.matchedSql;
        unmatchedSql = compiled.unmatchedSql;
      } catch (e) {
        phaseBError = e instanceof Error ? e.message : String(e);
      }

      if (!phaseBError) {
        try {
          // Truncate the previous materialisation INSIDE the savepoint
          // — if the materialise INSERT below fails, the rollback
          // restores the previous data instead of leaving the outputs
          // wiped. Mirrors the Transform / Join path.
          await client.query(
            `DELETE FROM dataset_rows WHERE dataset_id = ANY($1::uuid[])`,
            [[matchedDsId, unmatchedDsId]],
          );

          // Materialise both branches in a single statement. Two data-
          // modifying CTEs share the same source CTE so both INSERTs
          // see the same snapshot — the partition is exhaustive at the
          // moment of execution. transaction_id is shared across both
          // branches because they're the SAME apply operation (one
          // partition split into two outputs).
          const txnId = randomUUID();
          // LINCHPIN: fuente por la facade — PG no-op / hydrate nativo (misma tx).
          const { sourceTable } = await resolvePipelineSource(client, sourceDatasetId, workspaceId);
          const sourceCte = buildSourceCTE(sourceSchema, undefined, { sourceTable });
          const fullSql =
            `WITH ${sourceCte},\n` +
            `  matched_ins AS (\n` +
            `    INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
            `    SELECT $2::uuid, $4::uuid,\n` +
            `           (row_number() OVER () - 1)::int,\n` +
            `           to_jsonb(__matched_rows__.*)\n` +
            `    FROM (${matchedSql}) AS __matched_rows__\n` +
            `    RETURNING 1\n` +
            `  ),\n` +
            `  unmatched_ins AS (\n` +
            `    INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
            `    SELECT $3::uuid, $4::uuid,\n` +
            `           (row_number() OVER () - 1)::int,\n` +
            `           to_jsonb(__unmatched_rows__.*)\n` +
            `    FROM (${unmatchedSql}) AS __unmatched_rows__\n` +
            `    RETURNING 1\n` +
            `  )\n` +
            `SELECT\n` +
            `  (SELECT count(*) FROM matched_ins)   AS matched_count,\n` +
            `  (SELECT count(*) FROM unmatched_ins) AS unmatched_count`;

          // Both branches write in ONE PG statement. Resolve each target's sink:
          // both pg → the combined statement (default). Both iceberg → TWO native
          // writes (a split can't target two Iceberg tables in one statement) —
          // each branch regenerates its own snapshot (replace-first). Mixed → throw
          // (flip the pair together). The DELETE above is a no-op on a native target.
          const matchedSink = await resolveDatasetRowSink('pipeline.output', matchedDsId, { workspaceId });
          const unmatchedSink = await resolveDatasetRowSink('pipeline.output', unmatchedDsId, { workspaceId });
          if (matchedSink.sink === 'iceberg' && unmatchedSink.sink === 'iceberg') {
            matchedCount = await writeOutputToTrident(client, {
              datasetId: matchedDsId,
              workspaceId,
              computeSql: `WITH ${sourceCte}\nSELECT to_jsonb(__r.*) AS data FROM (${matchedSql}) AS __r`,
              params: [sourceDatasetId],
              columns: compiledOutputSchema,
              writeMode: 'replace',
              sourceRefs: [{ datasetId: sourceDatasetId }],
            });
            unmatchedCount = await writeOutputToTrident(client, {
              datasetId: unmatchedDsId,
              workspaceId,
              computeSql: `WITH ${sourceCte}\nSELECT to_jsonb(__r.*) AS data FROM (${unmatchedSql}) AS __r`,
              params: [sourceDatasetId],
              columns: compiledOutputSchema,
              writeMode: 'replace',
              sourceRefs: [{ datasetId: sourceDatasetId }],
            });
          } else if (matchedSink.sink === 'pg' && unmatchedSink.sink === 'pg') {
            const countRes = await client.query<{
              matched_count: string;
              unmatched_count: string;
            }>(fullSql, [sourceDatasetId, matchedDsId, unmatchedDsId, txnId]);
            matchedCount   = Number(countRes.rows[0]?.matched_count   ?? 0);
            unmatchedCount = Number(countRes.rows[0]?.unmatched_count ?? 0);
          } else {
            throw new Error(
              '[split] both branches must resolve to the same sink — flip matched + unmatched ' +
                'together (pin both to pg, or both to iceberg_native)',
            );
          }

          // Refresh row_count on both output datasets + bump the
          // compiled schema (may differ from sourceSchema if the
          // compiler hoists/renames columns).
          await client.query(
            `UPDATE datasets
                SET row_count = CASE WHEN id = $1 THEN $2::bigint ELSE $3::bigint END,
                    schema = $5::jsonb,
                    column_count = $6
              WHERE id = ANY($4::uuid[])`,
            [
              matchedDsId, matchedCount, unmatchedCount,
              [matchedDsId, unmatchedDsId],
              JSON.stringify(compiledOutputSchema),
              compiledOutputSchema.length,
            ],
          );
        } catch (e) {
          phaseBError = e instanceof Error ? e.message : String(e);
        }
      }

      if (phaseBError) {
        // Roll back materialise + schema updates. Pair + empty outputs
        // (from before the SAVEPOINT) stay alive.
        await client.query('ROLLBACK TO SAVEPOINT materialise');
        // Mark the pair as error inside the SAME tx so the COMMIT below
        // atomically lands { pair created, status=error, outputs exist
        // empty }. The frontend sees a coherent artefact with red border.
        await client.query(
          `UPDATE transform_paths
              SET status            = 'error',
                  output_dataset_id = CASE WHEN id = $1 THEN $2::uuid ELSE $3::uuid END,
                  widget_snapshot   = $4,
                  output_schema     = $5,
                  column_count      = $6,
                  row_count         = 0,
                  error_message     = $7,
                  applied_at        = now(),
                  applied_by        = $8
            WHERE id = ANY($9::uuid[])`,
          [
            matched.id,
            matchedDsId,
            unmatchedDsId,
            JSON.stringify(spec),
            JSON.stringify(sourceSchema),
            sourceSchema.length,
            phaseBError,
            appliedBy,
            pairIdsForErrorMark,
          ],
        );
        outcome = 'error';
        errorMsg = phaseBError;
      } else {
        // Phase B succeeded — persist applied state on both rows.
        await client.query(
          `UPDATE transform_paths
              SET status            = 'success',
                  output_dataset_id = CASE WHEN id = $1 THEN $2::uuid ELSE $3::uuid END,
                  widget_snapshot   = $4,
                  output_schema     = $5,
                  column_count      = $6,
                  row_count         = CASE WHEN id = $1 THEN $7::bigint ELSE $8::bigint END,
                  error_message     = NULL,
                  applied_at        = now(),
                  applied_by        = $9
            WHERE id = ANY($10::uuid[])`,
          [
            matched.id,
            matchedDsId,
            unmatchedDsId,
            JSON.stringify(spec),
            JSON.stringify(compiledOutputSchema),
            compiledOutputSchema.length,
            matchedCount,
            unmatchedCount,
            appliedBy,
            pairIdsForErrorMark,
          ],
        );
      }

      await client.query('COMMIT');

      return {
        status: phaseBError ? 'error' : 'success',
        matched: {
          branch: 'matched',
          transformPathId: matched.id,
          outputDatasetId: matchedDsId,
          rowCount: matchedCount,
        },
        unmatched: {
          branch: 'unmatched',
          transformPathId: unmatched.id,
          outputDatasetId: unmatchedDsId,
          rowCount: unmatchedCount,
        },
        outputSchema: compiledOutputSchema,
        errorMessage: phaseBError ?? undefined,
      };
    } catch (err) {
      outcome = 'error';
      errorMsg = err instanceof Error ? err.message : String(err);
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    } finally {
      client.release();
    }
  } finally {
    if (compiledProblems.length > 0 && pipelineIdForProblems) {
      persistProblems(pool, {
        workspaceId,
        pipelineId: pipelineIdForProblems,
        createdBy: appliedBy,
        // Persist against the matched output (canonical primary for
        // the pair) — the unmatched dataset is the same problem
        // surface, splitting telemetry would just duplicate noise.
        datasetId: materializedIds[0] ?? null,
        problems: compiledProblems,
      }).catch((err) => {
        console.warn(
          '[applySplitPath] persist problems failed:',
          err?.message ?? err,
        );
      });
    }

    if (outcome === 'error' && pairIdsForErrorMark.length > 0) {
      pool
        .query(
          `UPDATE transform_paths
              SET status          = 'error',
                  widget_snapshot = $1,
                  error_message   = $2,
                  applied_at      = now(),
                  applied_by      = $3
            WHERE id = ANY($4::uuid[])`,
          [JSON.stringify(spec), errorMsg, appliedBy, pairIdsForErrorMark],
        )
        .catch((e) => {
          console.warn(
            '[applySplitPath] failed to mark transform_paths errored:',
            e?.message ?? e,
          );
        });
    }
  }
}

/** Resolve the output dataset for one branch of a Split pair.
 *  - Re-apply path: returns the existing `output_dataset_id` as-is.
 *    The destructive work (DELETE old rows + schema UPDATE) is the
 *    caller's responsibility and MUST happen inside the SAVEPOINT
 *    so a Phase B failure rolls back instead of wiping good data.
 *  - First-apply path: creates the project_files + datasets rows
 *    with a branch-suffixed name + seed schema, and returns the new id.
 *
 *  Lives in Phase A — must NOT delete or mutate any post-create rows
 *  (the rollback won't reach pre-SAVEPOINT changes). */
async function resolveSplitOutputDataset(
  client: PoolClient,
  branchRow: SplitTransformPathRow,
  sourceDataset: SourceDatasetRow,
  outputSchema: SchemaColumn[],
  appliedBy: string,
  branch: SplitOutputBranch,
): Promise<string> {
  if (branchRow.output_dataset_id) {
    return branchRow.output_dataset_id;
  }

  // First apply for this branch — create project_files + datasets row.
  const sourceFileRes = await client.query<{ parent_id: string | null }>(
    `SELECT parent_id FROM project_files WHERE id = $1`,
    [sourceDataset.file_id],
  );
  const sourceParent = sourceFileRes.rows[0]?.parent_id ?? null;

  // Dataset name mirrors the transform_paths name — `branchRow.name`
  // already carries the branch suffix (e.g. `Split (1) — matched`)
  // because the UNIQUE constraint on transform_paths(pipeline_id,
  // name) requires per-branch disambiguation. Re-suffixing here would
  // produce `Split (1) — matched — matched`, so we just use the row's
  // name verbatim.
  const datasetName = branchRow.name;

  // I·2a — por la PUERTA, y de paso el split deja de tirar dos cosas que sus
  // hermanos sí conservan: la procedencia del source y su tier. Un split es una
  // derivación como el transform y el join; que no lo pareciera era el drift.
  const provenance = await mergeUpstreamProvenance([{ datasetId: sourceDataset.id }]);

  const { datasetId } = await createDatasetArtifact(client, {
    workspaceId: branchRow.workspace_id,
    projectId: sourceDataset.project_id,
    createdBy: appliedBy,
    parentId: sourceParent,
    name: datasetName,
    service: 'transform_path',
    metadata: {
      intermediate: true,
      service: 'transform_path',
      transform_path_id: branchRow.id,
      source_dataset_id: sourceDataset.id,
      split_branch: branch,
      ...(provenance ? { provenance } : {}),
    },
    schema: outputSchema,
    tier: inheritedTier([tierOrNull(sourceDataset.tier)]),
  });
  return datasetId;
}
