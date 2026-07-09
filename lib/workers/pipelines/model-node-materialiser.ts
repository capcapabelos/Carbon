// lib/workers/pipelines/model-node-materialiser.ts
// ═══════════════════════════════════════════════════════════════════
// Materialise a Pipelines `model` node into a real predictions dataset
// (Track A — Node-orchestrated, windowed, capped).
//
// Flow, inside the caller's per-node SAVEPOINT (mirrors
// materialiseDatasetOutput's isolation — all-or-nothing per node):
//   1. resolve the model version + deployment-state gate (runModelInference)
//   2. load the upstream dataset's schema; fail fast if row_count > cap
//   3. compile inputMappings → a signature-named/typed projection (F1)
//   4. create / reuse the predictions dataset (createDatasetArtifact)
//   5. keyset-page the source in ≤WINDOW rows: project inputs → predict
//      window (F2) → map response to output rows (predictionOutput) →
//      INSERT a jsonb batch with a global row_index + a stable
//      __source_row_index__ correlation key
//   6. refresh the dataset row's schema + counts
//
// Cancel is checked between windows (the cancel granularity); a cap
// keeps the held transaction bounded until Track B (runner /predict/batch)
// lifts it. Built-in algorithm models only (v1) — resolveModelForInference
// fails fast on external / notebook-adapter versions.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { workerLogger } from '@/lib/logger';
import { projectionForColumn } from '@/lib/pipelines/sourceCte';
import { resolvePipelineSource } from '@/lib/pipelines/source-resolver';
import { compileModelInputProjection } from '@/lib/pipelines/modelInputCompiler';
import {
  resolveModelForInference,
  predictBuiltinWindow,
  type RunnerConfig,
} from '@/lib/ml/inference/runModelInference';
import {
  planModelOutputColumns,
  extractOutputRows,
  predictionRowCount,
  buildModelOutputSchema,
  SOURCE_ROW_KEY,
} from '@/lib/ml/inference/predictionOutput';
import { createDatasetArtifact } from './dataset-output-materialiser';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { lockDatasetForWrite } from '@/lib/pipelines/dataset-build-lock';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

const WINDOW_SIZE = Math.max(
  1,
  Math.min(1000, parseInt(process.env.MODEL_PREDICT_WINDOW || '1000', 10) || 1000),
);
const MAX_ROWS = Math.max(1, parseInt(process.env.MODEL_PREDICT_MAX_ROWS || '50000', 10) || 50000);

export type ModelMaterialiseErrorCode = 'NO_UPSTREAM' | 'ROW_CAP_EXCEEDED' | 'PREDICT_COUNT_MISMATCH' | 'CANCELLED';

export class ModelMaterialiseError extends Error {
  code: ModelMaterialiseErrorCode;
  constructor(code: ModelMaterialiseErrorCode, message: string) {
    super(message);
    this.name = 'ModelMaterialiseError';
    this.code = code;
  }
}

export interface ModelNodeSpec {
  /** Canvas node id (e.g. 'model-<modelId>'). */
  nodeId: string;
  modelId: string;
  modelName: string;
  alias: string | null;
  inputMappings: Record<string, import('@/lib/pipelines/conditionValue').ConditionValue>;
  /** Prior produced dataset (re-deploy) — truncated + reused when present. */
  producedDatasetId?: string | null;
  /** Display name for the predictions dataset. */
  name: string;
}

export interface MaterialiseModelArgs {
  /** Supabase admin client — registry resolution (worker has no JWT). */
  db: SupabaseClient;
  /** PG client inside the caller's per-node SAVEPOINT — row IO. */
  client: PoolClient;
  workspaceId: string;
  pipelineProjectId: string;
  deployedBy: string;
  modelNode: ModelNodeSpec;
  /** Resolved upstream dataset id (model-node-resolve). */
  sourceDatasetId: string;
  runner: RunnerConfig;
  /** Polled between windows; true → abort with CANCELLED. */
  isCancelled?: () => Promise<boolean>;
}

export interface MaterialiseModelResult {
  producedDatasetId: string;
  rowsWritten: number;
}

interface DatasetRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  schema: SchemaColumn[] | string | null;
  row_count: number | null;
}

function parseSchema(raw: SchemaColumn[] | string | null): SchemaColumn[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as SchemaColumn[]; } catch { return []; }
  }
  return raw;
}

export async function materialiseModelOutput(args: MaterialiseModelArgs): Promise<MaterialiseModelResult> {
  const { db, client, workspaceId, pipelineProjectId, deployedBy, modelNode, sourceDatasetId, runner, isCancelled } = args;

  if (!sourceDatasetId) {
    throw new ModelMaterialiseError('NO_UPSTREAM', `Model "${modelNode.name}" is not connected to an input dataset.`);
  }

  // ── 1. Resolve + gate (built-in only) ────────────────────────────
  const resolved = await resolveModelForInference(db, {
    workspaceId,
    modelName: modelNode.modelName,
    alias: modelNode.alias ?? 'production',
  });

  // ── 2. Upstream schema + cap ─────────────────────────────────────
  const srcRes = await client.query<DatasetRow>(
    `SELECT id, workspace_id, project_id, file_id, schema, row_count
       FROM datasets WHERE id = $1`,
    [sourceDatasetId],
  );
  const source = srcRes.rows[0];
  if (!source) {
    throw new ModelMaterialiseError('NO_UPSTREAM', `Upstream dataset ${sourceDatasetId} not found.`);
  }
  if (source.workspace_id !== workspaceId) {
    throw new ModelMaterialiseError('NO_UPSTREAM', `Upstream dataset ${sourceDatasetId} is not in this workspace.`);
  }
  const upstreamSchema = parseSchema(source.schema);
  if (upstreamSchema.length === 0) {
    throw new ModelMaterialiseError('NO_UPSTREAM', `Upstream dataset ${sourceDatasetId} has an empty schema.`);
  }
  if ((source.row_count ?? 0) > MAX_ROWS) {
    throw new ModelMaterialiseError(
      'ROW_CAP_EXCEEDED',
      `Model node supports up to ${MAX_ROWS.toLocaleString()} rows in this release; the upstream has ${source.row_count?.toLocaleString()}. Downsample upstream or wait for batch inference.`,
    );
  }

  // ── 3. Compile the input projection (fail on bad mappings) ───────
  const projection = compileModelInputProjection(
    modelNode.inputMappings, resolved.signatureInputs, upstreamSchema,
  );
  if (projection.problems.length > 0) {
    const p = projection.problems[0];
    throw new ModelMaterialiseError('NO_UPSTREAM', `Model "${modelNode.name}" input "${p.inputName}": ${p.message}`);
  }

  // ── 4. Output schema + produced dataset (create or reuse) ────────
  // Output = stable key + the model's PREDICTED columns (no upstream
  // passthrough — a model's output is its result, not its input).
  // buildModelOutputSchema is the single source of truth shared with the
  // canvas design-time cache.
  const outputColumns = planModelOutputColumns(resolved.task, resolved.signatureOutputs);
  const outputSchema: SchemaColumn[] = buildModelOutputSchema(outputColumns);

  const producedDatasetId = await ensureProducedDataset({
    client, workspaceId, pipelineProjectId, deployedBy, modelNode, sourceDatasetId,
    versionId: resolved.versionId, outputSchema,
  });

  // ── Stage 1 Fase 0 write seam — pipeline.output surface (model node) ──
  // The model output is a dataset_rows write; route it through the seam so it is
  // flippable. maxMode='pg' (port-registry.ts) keeps it on Postgres today.
  const sink = await resolveDatasetRowSink('pipeline.output', producedDatasetId, {
    workspaceId,
  });

  // ── 5. Windowed predict + write ──────────────────────────────────
  // __source__ projects the upstream columns the input mapping references;
  // SOURCE_ROW_KEY is excluded from the raw projection (it's aliased from
  // row_index, and a model-output upstream carries it — would duplicate).
  // The outer SELECT takes only the key + the mapped input projection — the
  // output is predictions, not a passthrough of the upstream.
  const sourceProjections = upstreamSchema
    .filter((c) => c.name !== SOURCE_ROW_KEY)
    .map(projectionForColumn)
    .join(',\n      ');
  // LINCHPIN: route the upstream read through the facade (source-resolver), like
  // transform/join/split. Snapshot resolves PG (no-op today); a native upstream
  // hydrates to a temp in THIS tx — so a model whose upstream flipped to
  // iceberg_native reads its rows instead of a drained dataset_rows (0 rows). The
  // temp carries the dataset_id column, so the `WHERE dataset_id = $1` still holds.
  const { sourceTable } = await resolvePipelineSource(client, sourceDatasetId, workspaceId);
  const readSql =
    `WITH __source__ AS (\n` +
    `    SELECT row_index AS "${SOURCE_ROW_KEY}"${sourceProjections ? `,\n      ${sourceProjections}` : ''}\n` +
    `    FROM ${sourceTable} WHERE dataset_id = $1\n` +
    `  )\n` +
    `  SELECT "${SOURCE_ROW_KEY}"${projection.projectionSql ? `,\n  ${projection.projectionSql}` : ''}\n` +
    `  FROM __source__\n` +
    `  WHERE "${SOURCE_ROW_KEY}" >= $2\n` +
    `  ORDER BY "${SOURCE_ROW_KEY}"\n` +
    `  LIMIT $3`;

  const transactionId = randomUUID();
  let nextStart = 0;
  let written = 0;

  for (;;) {
    if (isCancelled && (await isCancelled())) {
      throw new ModelMaterialiseError('CANCELLED', 'Deploy cancelled.');
    }
    const win = await client.query<Record<string, unknown>>(readSql, [sourceDatasetId, nextStart, WINDOW_SIZE]);
    const rows = win.rows;
    if (rows.length === 0) break;

    const instances = rows.map((r) => {
      const { [SOURCE_ROW_KEY]: _omit, ...inst } = r;
      return inst as Record<string, unknown>;
    });
    const srcKeys = rows.map((r) => Number(r[SOURCE_ROW_KEY]));

    const response = await predictBuiltinWindow(resolved, workspaceId, instances, runner);
    if (predictionRowCount(response) !== instances.length) {
      throw new ModelMaterialiseError(
        'PREDICT_COUNT_MISMATCH',
        `Model returned ${predictionRowCount(response)} predictions for ${instances.length} rows.`,
      );
    }

    // Each output row's data = ONLY the predicted columns (the model API
    // contract). Correlation to the source rides the NATIVE row_index: the
    // output row reuses the source row's row_index, so no synthetic key
    // column is written. `__k` (source key) + `__d` (prediction data) are
    // transport-only wrappers unpacked by the INSERT.
    const predRows = extractOutputRows(response, outputColumns);
    const dataBatch = predRows.map((pr, i) => ({ __k: srcKeys[i], __d: pr }));

    await sink.run({
      postgres: () =>
        client.query(
          `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
          `   SELECT $1, $2, (elem->>'__k')::int, elem->'__d'\n` +
          `     FROM jsonb_array_elements($3::jsonb) AS t(elem)`,
          [producedDatasetId, transactionId, JSON.stringify(dataBatch)],
        ),
      // 2d.2: model-node native write is deferred to 2d.3. The source↔prediction
      // correlation rides the reused source row_index (ml-runner owns __row_index
      // natively, so it can't be supplied) — it needs an explicit __source_row_key
      // data column + single-replace accumulation across windows (§9 open). Fail
      // loud so a premature flip is caught; inert under defaultMode=pg.
      iceberg: () => {
        throw new Error(
          '[pipeline.output] model-node native write deferred to 2d.3 — the source↔prediction ' +
            'correlation needs an explicit __source_row_key column (ml-runner owns __row_index) and ' +
            'single-replace accumulation across windows. Pin this predictions dataset to pg.',
        );
      },
    });

    written += rows.length;
    nextStart = srcKeys[srcKeys.length - 1] + 1;
    if (rows.length < WINDOW_SIZE) break;
  }

  // ── 6. Finalise the dataset row ──────────────────────────────────
  await client.query(
    `UPDATE datasets
        SET schema = $2, column_count = $3, row_count = $4, status = 'active',
            sync_error = NULL, last_sync_at = now()
      WHERE id = $1`,
    [producedDatasetId, JSON.stringify(outputSchema), outputSchema.length, written],
  );

  workerLogger.info(
    { modelNodeId: modelNode.nodeId, modelName: modelNode.modelName, producedDatasetId, rowsWritten: written, task: resolved.task },
    '[PipelineDeploy] model output materialised',
  );

  return { producedDatasetId, rowsWritten: written };
}

interface EnsureArgs {
  client: PoolClient;
  workspaceId: string;
  pipelineProjectId: string;
  deployedBy: string;
  modelNode: ModelNodeSpec;
  sourceDatasetId: string;
  versionId: string;
  outputSchema: SchemaColumn[];
}

/** Reuse the prior predictions dataset (truncate its rows) when it still
 *  resolves, else create a fresh one — so downstream sourceDatasetId
 *  references stay stable across re-deploys. */
async function ensureProducedDataset(args: EnsureArgs): Promise<string> {
  const { client, workspaceId, pipelineProjectId, deployedBy, modelNode, sourceDatasetId, versionId, outputSchema } = args;

  if (modelNode.producedDatasetId) {
    // Workspace-scoped existence check (admin client → no RLS): a
    // client-minted producedDatasetId that collided with a dataset in
    // ANOTHER workspace must NOT be reused/truncated here.
    const exists = await client.query<{ id: string }>(
      `SELECT id FROM datasets WHERE id = $1 AND workspace_id = $2`,
      [modelNode.producedDatasetId, workspaceId],
    );
    if (exists.rows[0]) {
      // Serialize concurrent builds writing this produced dataset (P0.4), BEFORE
      // the truncate-on-reuse DELETE — the lock covers the DELETE + the caller's
      // subsequent INSERT loop (same xact). One lock per model tx → deadlock-free.
      await lockDatasetForWrite(client, modelNode.producedDatasetId);
      // ── Stage 1 Fase 0 write seam — pipeline.output (truncate-on-reuse) ──
      const reuseSink = await resolveDatasetRowSink('pipeline.output', modelNode.producedDatasetId, {
        workspaceId,
      });
      await reuseSink.run({
        postgres: () =>
          client.query(`DELETE FROM dataset_rows WHERE dataset_id = $1`, [modelNode.producedDatasetId]),
        // 2d.2: model-node native write deferred to 2d.3 (see the per-window write
        // arm below). Fail loud on a premature flip; inert under defaultMode=pg.
        iceberg: () => {
          throw new Error(
            '[pipeline.output] model-node native write deferred to 2d.3 — pin this predictions dataset to pg.',
          );
        },
      });
      return modelNode.producedDatasetId;
    }
  }

  const { datasetId } = await createDatasetArtifact(client, {
    // Reuse the id the canvas node minted at spawn (producedDatasetId)
    // so the design-time wiring (downstream source_dataset_id) and the
    // deployed datasets row are the same id. Falls back to a DB-minted
    // id only for legacy nodes authored before id-at-spawn.
    id: modelNode.producedDatasetId ?? undefined,
    workspaceId,
    projectId: pipelineProjectId,
    createdBy: deployedBy,
    parentId: null,
    name: modelNode.name,
    service: 'model_predictions',
    metadata: {
      intermediate: true,
      service: 'model_predictions',
      model_node_id: modelNode.nodeId,
      model_id: modelNode.modelId,
      version_id: versionId,
      source_dataset_id: sourceDatasetId,
    },
    schema: outputSchema,
  });
  // Fresh dataset (no rows to truncate); lock it so the caller's INSERT loop is
  // serialized against a concurrent build of the same id (P0.4).
  await lockDatasetForWrite(client, datasetId);
  return datasetId;
}
