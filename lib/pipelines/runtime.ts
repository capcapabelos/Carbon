// lib/pipelines/runtime.ts
// ═══════════════════════════════════════════════════════════════════
// Phase D — Transform path execution runtime.
//
// Bridges the SQL compiler (Phase C) with the actual storage layer.
// Datasets in this codebase don't live as separate Postgres tables;
// they're rows in `dataset_rows` keyed by `dataset_id`, with each row
// holding a JSONB `data` payload. To run a `WITH … SELECT` chain
// against one, we project the JSONB back into typed columns inside a
// leading CTE, then INSERT the final result back into `dataset_rows`
// under a new `dataset_id`.
//
// All DB work happens inside a single pg transaction so a failure at
// any point — input projection, the user's transforms, schema upsert
// — rolls back the new dataset + project_file rows that would
// otherwise leak.
// ═══════════════════════════════════════════════════════════════════

import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { compileStack, type SchemaColumn } from './sqlCompiler';
import { buildSourceCTE, combineSourceWithChain } from './sourceCte';
import { resolvePipelineSource } from './source-resolver';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { probeCapabilities, type RuntimeCapabilities } from './capabilities';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { mergeUpstreamProvenance } from '@/lib/compute/junction';
import { inheritedTier, tierOrNull, type DatasetTier } from '@/lib/datasets/tier';
import type { ProblemReport } from './problems';
import type { WidgetState } from './transformSpecs';

export type { RuntimeCapabilities, CapabilityKey } from './capabilities';

// ─────────────────────────────────────────────── Telemetry hook
// Phase 7 — consumers (PostHog, Datadog, custom) can register a
// callback that fires for each persisted ProblemReport. Decoupled
// from runtime.ts so swapping providers doesn't require touching
// the data plane.

type ProblemHook = (p: ProblemReport, ctx: { pipelineId: string; datasetId: string | null }) => void;
let _problemHook: ProblemHook | null = null;

/** Register a telemetry hook for ProblemReports. Called once per
 *  problem persisted by `runTransformStack`. The hook is wrapped in
 *  a try/catch so a misbehaving provider never breaks a run. */
export function setProblemHook(hook: ProblemHook | null): void {
  _problemHook = hook;
}

// Local pool — separate from `sql-query-pool.ts` so transform runs
// don't compete with interactive SQL queries for the 5-conn ceiling.
let _pool: Pool | null = null;

/** Exposed for new transform-path runtime helpers
 *  (`applyTransformPath`) — keep both code paths on the same hardened
 *  pool to avoid duplicate connection budgets. */
export function getRuntimePool(): Pool {
  return getPool();
}

function getPool(): Pool {
  if (_pool) return _pool;
  // Phase H.6 — prefer the locked-down `node_transform_runtime` role
  // when available. Falls back to SUPABASE_DB_URL so existing dev
  // setups keep working before the migration is applied.
  const connectionString =
    process.env.PIPELINE_RUNTIME_DB_URL || process.env.SUPABASE_DB_URL;
  if (!connectionString) {
    throw new Error('PIPELINE_RUNTIME_DB_URL / SUPABASE_DB_URL not set — transform runtime unavailable');
  }
  _pool = new Pool({
    connectionString,
    max: parseInt(process.env.PIPELINE_RUNTIME_POOL_MAX || '4', 10),
    min: 0,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
    application_name: 'pipeline-transform-runtime',
  });
  _pool.on('error', (err) => {
    console.error('[PipelineRuntime] Pool error:', err.message);
  });
  return _pool;
}

const STATEMENT_TIMEOUT_MS = parseInt(
  process.env.PIPELINE_RUNTIME_TIMEOUT_MS || '60000',
  10,
);

const PREVIEW_TIMEOUT_MS = parseInt(
  process.env.PIPELINE_RUNTIME_PREVIEW_TIMEOUT_MS || '15000',
  10,
);

// Maximum number of output rows a CROSS JOIN apply is allowed to
// produce. Pre-flight count×count check rejects the apply if the
// estimate exceeds this; the compiler also emits `LIMIT N+1` as an
// SQL-level backstop so a race between estimate and exec can't blow
// past the budget unbounded. 10M default — safe for typical Postgres
// shared_buffers and within statement_timeout budget for sequential
// scan + insert. Override via env for workspaces that genuinely need
// larger cartesian products.
export const JOIN_MAX_OUTPUT_ROWS = (() => {
  const raw = parseInt(process.env.PIPELINE_JOIN_MAX_OUTPUT_ROWS || '10000000', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 10_000_000;
})();

// ─────────────────────────────────────────────── Capabilities cache
// Phase 5 — extension/version detection runs once and caches for 5 min
// (or until `invalidateRuntimeCapabilities()` is called explicitly).
// First-touch is in `runTransformStack` / `executePipelineReadOnly` /
// the `/capabilities` endpoint.

const CAPS_TTL_MS = 5 * 60 * 1000;
let _cachedCaps: RuntimeCapabilities | null = null;
let _capsTimestamp = 0;
let _capsInflight: Promise<RuntimeCapabilities> | null = null;

/** Returns the current runtime DB capabilities, fetching + caching on
 *  first use. Concurrent callers during the inflight detection share
 *  the same promise so we never issue duplicate probes. */
export async function getRuntimeCapabilities(opts: { force?: boolean } = {}): Promise<RuntimeCapabilities> {
  const fresh = _cachedCaps && Date.now() - _capsTimestamp < CAPS_TTL_MS;
  if (!opts.force && fresh) return _cachedCaps!;
  if (_capsInflight) return _capsInflight;
  _capsInflight = (async () => {
    const client = await getPool().connect();
    try {
      const caps = await probeCapabilities((sql) => client.query(sql));
      _cachedCaps = caps;
      _capsTimestamp = Date.now();
      return caps;
    } finally {
      client.release();
      _capsInflight = null;
    }
  })();
  return _capsInflight;
}

/** Force a re-probe on next call. Call after a schema migration that
 *  installs / removes an extension, or for tests that swap the pool. */
export function invalidateRuntimeCapabilities(): void {
  _cachedCaps = null;
  _capsTimestamp = 0;
  _capsInflight = null;
}

/**
 * Run a read-only SQL query through the same hardened pool the
 * transform runtime uses. Wrapped in `BEGIN READ ONLY` + per-tx
 * `statement_timeout` so a runaway preview query can't tie up a
 * connection. Used by the /preview endpoint (Phase G) — kept in
 * `runtime.ts` so the same low-privilege DB role (Phase H.6)
 * services every transform-related query.
 */
export async function executePipelineReadOnly(
  sql: string,
  params: unknown[] = [],
): Promise<{ rows: any[]; rowCount: number }> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = '${PREVIEW_TIMEOUT_MS}ms'`);
    const result = await client.query(sql, params as any[]);
    await client.query('COMMIT');
    return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { /* best-effort */ });
    throw err;
  } finally {
    client.release();
  }
}

// ─────────────────────────────────────────────────────────── Run

export interface RunInput {
  workspaceId: string;
  /** Clerk userId — written to `created_by` on new rows. */
  createdBy: string;
  /** Existing dataset whose rows feed the chain. */
  inputDatasetId: string;
  /** The persisted Transform path stack — only `applied: true` widgets
   *  participate (drafts are skipped, mirroring `compileStack`). */
  widgets: WidgetState[];
  /** Display label for the new derived dataset. */
  outputName: string;
  /** Phase 7 — owning pipeline id. Used to attribute persisted
   *  ProblemReports to their pipeline for the traceability surface
   *  (`/api/pipelines/<id>/problems` + health panel). */
  pipelineId: string;
}

export interface RunResult {
  newDatasetId: string;
  /** `null` cuando el artefacto nace SIN satélite de Files (I·2a.2). Este camino
   *  hoy siempre lo crea, pero el tipo deja de mentir sobre la posibilidad. */
  newFileId: string | null;
  rowCount: number;
  outputSchema: SchemaColumn[];
}

interface InputDatasetRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  schema: SchemaColumn[] | null;
  name: string;
  /** I·2a — el tier del medallón del input, que el output HEREDA. No se leía. */
  tier: DatasetTier | null;
}

interface InputFileRow {
  id: string;
  parent_id: string | null;
}

// ─────────────────────────────────────────────── persistProblems
// Phase 7 — best-effort bulk insert of ProblemReports into
// `pipeline_run_problems`. Uses `unnest` for an efficient single-
// statement insert. Fired AFTER the main transform tx (so a failure
// here doesn't roll back the materialisation) and never throws —
// telemetry shouldn't break a successful run.

// Exported so the new `applyTransformPath` flow (lib/pipelines/
// transformPaths.ts) can reuse the same persistence path. The
// `setProblemHook` telemetry side-effect fires from here too.
export async function persistProblems(
  pool: Pool,
  args: {
    workspaceId: string;
    pipelineId: string;
    createdBy: string;
    datasetId: string | null;
    problems: ProblemReport[];
  },
): Promise<void> {
  if (args.problems.length === 0) return;
  const client = await pool.connect();
  try {
    const sql = `
      INSERT INTO pipeline_run_problems (
        workspace_id, pipeline_id, dataset_id,
        widget_id, severity, dimension, code, message,
        actionable, context, created_by
      )
      SELECT $1, $2, $3,
             w.widget_id, w.severity, w.dimension, w.code, w.message,
             w.actionable, w.context::jsonb, $4
      FROM unnest(
        $5::text[], $6::text[], $7::text[], $8::text[], $9::text[],
        $10::text[], $11::text[]
      ) AS w(widget_id, severity, dimension, code, message, actionable, context)
    `;
    await client.query(sql, [
      args.workspaceId,
      args.pipelineId,
      args.datasetId,
      args.createdBy,
      args.problems.map((p) => p.widgetId),
      args.problems.map((p) => p.severity),
      args.problems.map((p) => p.dimension),
      args.problems.map((p) => p.code),
      args.problems.map((p) => p.message),
      args.problems.map((p) => p.actionable ?? null),
      args.problems.map((p) => JSON.stringify(p.context ?? {})),
    ]);
    // Telemetry hook fires only after the row is durably persisted.
    if (_problemHook) {
      const ctx = { pipelineId: args.pipelineId, datasetId: args.datasetId };
      for (const p of args.problems) {
        try { _problemHook(p, ctx); } catch { /* swallow — providers must not break runs */ }
      }
    }
  } finally {
    client.release();
  }
}

/**
 * Run a Transform path stack: project the input dataset out of JSONB,
 * apply the compiled CTE chain, and materialize the result back into
 * `dataset_rows` under a brand-new dataset record.
 *
 * Returns `{newDatasetId, newFileId, rowCount, outputSchema}` on
 * success. Throws on any failure — caller should surface the message
 * to the user (the error texts are meant to be human-readable).
 */
export async function runTransformStack(input: RunInput): Promise<RunResult> {
  const { workspaceId, createdBy, inputDatasetId, widgets, outputName, pipelineId } = input;

  // Pre-validate before opening a transaction.
  const trimmedName = outputName.trim();
  if (!trimmedName) throw new Error('Output name is required');
  if (trimmedName.length > 200) throw new Error('Output name is too long (max 200)');
  if (widgets.length === 0) throw new Error('Cannot run an empty transform stack');
  if (!widgets.some((w) => w.applied)) {
    throw new Error('No applied widgets — apply at least one transform before running');
  }

  const pool = getPool();
  const client = await pool.connect();

  // Phase 7 — captured outside the main tx so the finally block can
  // persist them whether the run succeeded or failed (compile errors
  // are valuable telemetry too).
  let compiledProblems: ProblemReport[] = [];
  let materializedDatasetId: string | null = null;

  try {
   try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}ms'`);

    // 1. Load input dataset + verify it belongs to the workspace.
    const dsRes = await client.query<InputDatasetRow>(
      `SELECT id, workspace_id, project_id, file_id, schema, name, tier
         FROM datasets
        WHERE id = $1`,
      [inputDatasetId],
    );
    const inputDataset = dsRes.rows[0];
    if (!inputDataset) throw new Error('Input dataset not found');
    if (inputDataset.workspace_id !== workspaceId) {
      throw new Error('Input dataset does not belong to this workspace');
    }
    const inputSchema = inputDataset.schema ?? [];
    if (inputSchema.length === 0) {
      throw new Error('Input dataset has no schema — nothing to project');
    }

    // 2. Compile the stack against the typed schema. `__source__` is
    //    the CTE name we wrap the JSONB projection with below.
    //    Phase 5 — pass capabilities so transforms requiring a missing
    //    extension fail at compile-time with a clean MISSING_CAPABILITY
    //    error instead of running into an opaque PG runtime error.
    const capabilities = await getRuntimeCapabilities();
    const compiled = compileStack(widgets, '__source__', inputSchema, { capabilities });
    compiledProblems = compiled.problems;

    // Materialization refuses to run a partial chain. If any widget
    // failed to compile (schema drift, unknown transform, malformed
    // expression) the user must fix it via the per-widget Apply path
    // first — the UI surfaces the offending widget via the error
    // indicator. Throwing here propagates a 422-shaped error up.
    if (compiled.compileErrors.size > 0) {
      const first = compiled.compileErrors.values().next().value as string;
      const count = compiled.compileErrors.size;
      throw new Error(
        `Pipeline has ${count} compile error${count === 1 ? '' : 's'}. First: ${first}`,
      );
    }

    // 3. Look up parent folder for the new project_file.
    const fileRes = await client.query<InputFileRow>(
      'SELECT id, parent_id FROM project_files WHERE id = $1',
      [inputDataset.file_id],
    );
    const inputFile = fileRes.rows[0];
    if (!inputFile) throw new Error('Input dataset is missing its file_id row');

    // 4-5. I·2a — el satélite y la fila de `datasets` por la PUERTA. Esto era la
    // cuarta copia del cuerpo de `createDatasetArtifact`, y como las otras tres
    // había envejecido: sin tier heredado y sin procedencia.
    const provenance = await mergeUpstreamProvenance([{ datasetId: inputDatasetId }]);

    const { datasetId: newDatasetId, fileId: newFileId } = await createDatasetArtifact(client, {
      workspaceId,
      projectId: inputDataset.project_id,
      createdBy,
      parentId: inputFile.parent_id,
      name: trimmedName,
      service: 'transform',
      metadata: {
        service: 'transform',
        source_dataset_id: inputDatasetId,
        ...(provenance ? { provenance } : {}),
      },
      schema: compiled.outputSchema,
      tier: inheritedTier([tierOrNull(inputDataset.tier)]),
    });

    // 6. Build + execute the materializing INSERT. The leading
    //    `__source__` CTE projects the input JSONB back into typed
    //    columns; the compiled chain runs against it; the final
    //    INSERT writes its rows into dataset_rows under `newDatasetId`.
    //    LINCHPIN: la fuente se resuelve por la facade (source-resolver) — hoy PG
    //    no-op (mode=off); un source Iceberg-nativo se hidrata en una temp (misma
    //    tx) y el CTE lee de ella sin cambio. El INSERT de salida sigue en PG (paso 6).
    const { sourceTable } = await resolvePipelineSource(client, inputDatasetId, workspaceId);
    const sourceCte = buildSourceCTE(inputSchema, undefined, { sourceTable });
    const { ctes, finalSelect } = combineSourceWithChain(sourceCte, compiled.sql);

    // Per-run "write batch" identifier. `dataset_rows.transaction_id`
    // is NOT NULL (the legacy FK to dataset_transactions was dropped
    // by migration 20260633, so any uuid satisfies the column without
    // a satellite registry row). Same pattern as applyTransformPath /
    // applyJoinPath / applySplitPath.
    const txnId = randomUUID();
    const fullSql =
      `WITH ${ctes}\n` +
      `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
      `SELECT $2::uuid, $3::uuid,\n` +
      `       (row_number() OVER () - 1)::int,\n` +
      `       to_jsonb(__final_rows__.*)\n` +
      `FROM (${finalSelect}) AS __final_rows__`;

    // Route the WRITE through the write-seam (pipeline.output, PG-clamped today →
    // inert-but-ready; 2d.1 adds the iceberg arm).
    const runtimeSink = await resolveDatasetRowSink('pipeline.output', newDatasetId, { workspaceId });
    const insertRes = await runtimeSink.run({ postgres: () => client.query(fullSql, [inputDatasetId, newDatasetId, txnId]) });
    const rowCount = insertRes.rowCount ?? 0;

    // 7. Backfill row_count on the dataset.
    await client.query(
      'UPDATE datasets SET row_count = $1 WHERE id = $2',
      [rowCount, newDatasetId],
    );

    await client.query('COMMIT');
    materializedDatasetId = newDatasetId;

    return {
      newDatasetId,
      newFileId,
      rowCount,
      outputSchema: compiled.outputSchema,
    };
   } catch (err) {
    await client.query('ROLLBACK').catch(() => { /* best-effort */ });
    throw err;
   } finally {
    client.release();
   }
  } finally {
    // Phase 7 — best-effort persist whatever problems we captured
    // (compile errors + warnings + info), regardless of whether the
    // main tx committed or rolled back. Persists on a separate
    // connection so a problems-table failure can't take down the
    // run; never throws so the user-facing flow keeps the original
    // error surface intact.
    if (compiledProblems.length > 0) {
      persistProblems(pool, {
        workspaceId, pipelineId, createdBy,
        datasetId: materializedDatasetId,
        problems: compiledProblems,
      }).catch((err) => {
        console.warn('[runTransformStack] persist problems failed:', err?.message ?? err);
      });
    }
  }
}
