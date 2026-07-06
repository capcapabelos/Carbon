// lib/workers/pipelines/deploy-worker.ts
//
// BullMQ wiring for the pipeline deploy worker. Phase A scope:
//   1. Claim the `deployed_pipelines` row (idempotent state guard).
//   2. Load the pipeline spec, extract the selected output node specs
//      ("Deploy logic" task — the conceptual prep step).
//   3. Per output, dispatch by kind:
//        dataset      → INSERT-SELECT into a new/reused dataset
//        object_type  → ontology materialisation (object_types +
//                        properties + objects via syncDatasetToObjects)
//      Each materialise runs in its own transaction so a partial deploy
//      leaves earlier outputs committed at their new state. Tick the
//      "Build outputs" progress after each.
//   4. After the loop, patch each successfully-deployed node's
//      `data.status`/`data.producedDatasetId`/`data.deployedAt` into
//      the pipeline spec with `jsonb_set` (precise field patches — the
//      user's autosave touches the whole `spec`, so locking the
//      pipelines row briefly avoids the race).
//   5. Finalise the deploy row as success or failed.
//
// Every state change writes to BD + publishes a snapshot to the
// Redis channel `deploy:<deploymentId>` so the SSE endpoint streams
// the update straight to the frontend's DeployingView.

import { Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import {
  materialiseDatasetOutput,
  type DatasetOutputNodeSpec,
} from './dataset-output-materialiser';
import {
  materialiseObjectTypeOutput,
  type ObjectTypeOutputNodeSpec,
} from './object-type-output-materialiser';
import { propagateReadModes, type ReadMode } from '@/lib/pipelines/readMode';
import { WriteModeConfigError } from './dataset-write-strategies/errors';
import { ExpectationCheckError, type ExpectationWarning } from './expectations';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import { assertWorkspaceMatch } from './workspace-guards';
import { runModelPrePass, type PrePassSpec } from './model-prepass';
import { runModelDownstreamReapply } from './model-downstream-reapply';
import { runCheckpointPrePass } from './checkpoint-prepass';
import {
  materialiseEphemeralCheckpoints,
  redirectedSource,
  reapDeployCheckpoints,
  type EphemeralCheckpoint,
  type CheckpointRedirect,
} from './checkpoint-ephemeral';
import { planBuild, type PlanNode, type PlanEdge } from '@/lib/pipelines/buildPlan';
import { isTransientStrategy, type CheckpointStrategy } from '@/lib/pipelines/checkpointStrategy';
import { supabaseAdmin } from '@/lib/db/client';
import { runWithPatchRetry } from './spec-patch';
import { errorContext } from './error-context';

export interface PipelineDeployJobData {
  deploymentId: string;
  pipelineId: string;
  workspaceId: string;
  selectedOutputIds: string[];
  /** Pre-resolved output folder, set by the POST /deploy route:
   *    `undefined` → user never picked a folder; the worker uses each
   *                  output's source-dataset parent (current default).
   *    `null`      → user picked a folder but it was deleted / moved
   *                  out of the pipeline's project before submit;
   *                  worker falls back to the project root.
   *    `<uuid>`    → validated folder; worker uses it as the parent
   *                  for every produced dataset's project_files row. */
  outputFolderId?: string | null;
}

interface DeployTask {
  id: string;
  label: string;
  state: 'pending' | 'running' | 'done' | 'failed';
  /** Discriminator + kind for output rows; absent on the leading
   *  `logic` row. Carried through verbatim so the SSE snapshots
   *  reach the panel with everything it needs to render. */
  outputKind?: 'dataset' | 'object_type';
  /** Set on `output:<outputId>` rows once the worker has finished
   *  materialising them. One of:
   *    `producedDatasetId`    → set when the output's kind was 'dataset'
   *    `producedObjectTypeId` → set when the output's kind was 'object_type'
   *  The deploy panel reads whichever is present from each SSE
   *  snapshot and patches the matching canvas node's data live, so
   *  the artifact flips to "Deployed and built" the moment the row
   *  goes `done`. */
  producedDatasetId?: string;
  producedObjectTypeId?: string;
  /** Telemetry triple set on `done` tasks (dataset + object_type).
   *  Surfaced by the panel as chips so the user can read the row
   *  breakdown without diving into worker logs. Absent on failed /
   *  pending / running. */
  writeResult?: {
    rowsWritten: number;
    rowsSkipped: number;
    rowsPreserved: number;
  };
  /** The mode the strategy actually ran. May differ from the spec's
   *  `writeMode` if `resolveWriteMode` downgraded a kind-incompatible
   *  / legacy value. Useful for the panel to label the counter chips
   *  ("23 skipped (append_new) — PK collisions"). */
  writeMode?: string;
  /** Machine-readable code from `WriteModeConfigError`. Drives the
   *  panel's actionable error chip: when present, the row is treated
   *  as a "fix your config" failure (CTA back to the Configure write
   *  mode popover) rather than the generic red-error treatment used
   *  for infrastructure / SQL failures. */
  errorCode?: string;
  /** Columns the user picked that triggered the config error. The
   *  panel can highlight them in the popover when the user clicks the
   *  CTA, so the fix path is "click → see exactly what to repick". */
  errorColumns?: string[];
  /** Set when this output failed a 'fail'-behavior data expectation.
   *  Drives the panel's "expectation failed" chip + CTA back to the
   *  Configure expectations popover. The build for this output rolled
   *  back, so no rows were committed. */
  expectationFailure?: {
    expectationId: string;
    type: string;
    reason: string;
    columns?: string[];
  };
  /** Set on `done` outputs that passed their 'fail' expectations but
   *  tripped one or more 'warn'-behavior ones — the build succeeded,
   *  yet the panel shows caution chips so the user knows the data
   *  drifted from expectation. */
  expectationWarnings?: ExpectationWarning[];
  /** Set when the worker materialised the artifact successfully but
   *  the post-deploy spec-patch step exhausted retries. The artifact
   *  exists (deploy succeeded) yet the canvas's `data.producedXId`
   *  field is stale, so the panel renders a "deployed but canvas is
   *  stale — reload" chip rather than a green check. Reload pulls
   *  the spec from the DB, where this field is updated on the next
   *  successful deploy. */
  specPatchFailed?: boolean;
}

function outputTaskId(outputId: string): string {
  return `output:${outputId}`;
}

interface DeployedRow {
  id: string;
  status: string;
  tasks: DeployTask[];
  started_at: string | null;
  finished_at: string | null;
  error_message: string | null;
  triggered_by: string;
}

interface PipelineRow {
  id: string;
  workspace_id: string;
  project_id: string;
  spec: PipelineSpec | null;
}

interface PipelineSpec {
  nodes?: PipelineSpecNode[];
  edges?: unknown[];
  [k: string]: unknown;
}

interface PipelineSpecNode {
  id: string;
  type?: string;
  data?: PipelineOutputNodeSpecData;
  [k: string]: unknown;
}

interface PipelineOutputNodeSpecData {
  outputId: string;
  kind: 'dataset' | 'object_type';
  name: string;
  sourceDatasetId: string;
  typeOverrides?: Record<string, string>;
  excludedColumns?: string[];
  columnNames?: Record<string, string>;
  addedColumns?: Array<{ name: string; type: string }>;
  producedDatasetId?: string | null;
  producedObjectTypeId?: string | null;
  /** User-customised display fields for object_type outputs.
   *  Threaded through to the materialiser → `object_types` row
   *  → Model Manager / Files tab views. */
  iconName?: string | null;
  iconColor?: string | null;
  pluralName?: string | null;
  /** Write-mode selection for dataset outputs (snapshot_replace,
   *  append_new, append_always, default). Stored as a free string on
   *  the canvas spec; the materialiser resolves it through
   *  `resolveWriteMode` so unknown / legacy values land as
   *  `'default'`. Ignored entirely by object_type outputs. */
  writeMode?: string;
  /** Upstream column names that compose the primary key for write
   *  modes that need one (`snapshot_replace`, `append_new`). Order
   *  matters — used in Phase B for deterministic ON CONFLICT clauses. */
  writeModePrimaryKeys?: string[];
  /** Build-time data expectations on this output (dataset kind).
   *  Threaded verbatim into the materialiser, which evaluates them
   *  against the produced rows. See `lib/pipelines/dataExpectations.ts`. */
  expectations?: DataExpectation[];
  /** Chosen Warehouse destination (catalog + schema) for a dataset output.
   *  Its `schemaId` is threaded to the materialiser to stamp
   *  `datasets.schema_id`; absent → main.default via the DB trigger. */
  warehouseDestination?: { catalogId: string; catalogName: string; schemaId: string; schemaName: string };
  status?: 'pending' | 'deployed';
  [k: string]: unknown;
}

// Polling cadence to check for cancellation between heavy steps.
const CANCEL_POLL_MS = 500;

// Per-output materialise has a hard ceiling so a runaway INSERT-SELECT
// can't pin a connection forever. 5 min covers very large datasets;
// the real upper bound is mostly Postgres + memory.
const PER_OUTPUT_TIMEOUT_MS = parseInt(
  process.env.PIPELINE_DEPLOY_OUTPUT_TIMEOUT_MS || '300000',
  10,
);

interface DeployedOutputPatch {
  outputId: string;
  /** Set when the output materialised a dataset. */
  producedDatasetId?: string;
  /** Set when the output materialised an object type. */
  producedObjectTypeId?: string;
  deployedAt: string;
}


// ──────────────────────────────────────────────────────────────────
// BD helpers (admin pool — no RLS)
// ──────────────────────────────────────────────────────────────────

async function fetchRow(deploymentId: string): Promise<DeployedRow | null> {
  const { rows } = await workerDb.query<DeployedRow>(
    `SELECT id, status, tasks, started_at, finished_at, error_message, triggered_by
       FROM public.deployed_pipelines WHERE id = $1`,
    [deploymentId],
  );
  return rows[0] ?? null;
}

async function claimRow(deploymentId: string): Promise<DeployedRow | null> {
  // Idempotent claim: only flip pending → running. If a duplicate
  // job somehow reaches us (e.g. requeue from a crashed worker)
  // and the row is already running/terminal, this returns null and
  // the worker exits cleanly.
  const { rows } = await workerDb.query<DeployedRow>(
    `UPDATE public.deployed_pipelines
        SET status     = 'running',
            started_at = COALESCE(started_at, now())
      WHERE id = $1 AND status = 'pending'
      RETURNING id, status, tasks, started_at, finished_at, error_message, triggered_by`,
    [deploymentId],
  );
  return rows[0] ?? null;
}

async function writeTasks(
  deploymentId: string,
  tasks: DeployTask[],
): Promise<DeployedRow | null> {
  const { rows } = await workerDb.query<DeployedRow>(
    `UPDATE public.deployed_pipelines
        SET tasks = $2::jsonb
      WHERE id = $1 AND status = 'running'
      RETURNING id, status, tasks, started_at, finished_at, error_message, triggered_by`,
    [deploymentId, JSON.stringify(tasks)],
  );
  return rows[0] ?? null;
}

async function finalise(
  deploymentId: string,
  status: 'success' | 'failed',
  tasks: DeployTask[],
  errorMessage: string | null,
): Promise<DeployedRow | null> {
  const { rows } = await workerDb.query<DeployedRow>(
    `UPDATE public.deployed_pipelines
        SET status        = $2,
            tasks         = $3::jsonb,
            finished_at   = now(),
            error_message = $4
      WHERE id = $1
      RETURNING id, status, tasks, started_at, finished_at, error_message, triggered_by`,
    [deploymentId, status, JSON.stringify(tasks), errorMessage],
  );
  return rows[0] ?? null;
}

async function readStatusOnly(deploymentId: string): Promise<string | null> {
  const { rows } = await workerDb.query<{ status: string }>(
    `SELECT status FROM public.deployed_pipelines WHERE id = $1`,
    [deploymentId],
  );
  return rows[0]?.status ?? null;
}

async function loadPipelineRow(pipelineId: string): Promise<PipelineRow | null> {
  const { rows } = await workerDb.query<PipelineRow>(
    `SELECT id, workspace_id, project_id, spec
       FROM public.pipelines WHERE id = $1`,
    [pipelineId],
  );
  return rows[0] ?? null;
}


// ──────────────────────────────────────────────────────────────────
// Spec parsing — extract output node specs the worker needs to build
// ──────────────────────────────────────────────────────────────────

function extractOutputNodes(
  spec: PipelineSpec | null,
): Map<string, { node: PipelineSpecNode; index: number }> {
  const nodes = spec?.nodes ?? [];
  const byOutputId = new Map<string, { node: PipelineSpecNode; index: number }>();
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (!n || n.type !== 'pipeline_output') continue;
    const outputId = n.data?.outputId;
    if (!outputId) continue;
    byOutputId.set(outputId, { node: n, index: i });
  }
  return byOutputId;
}

function toDatasetOutputSpec(node: PipelineSpecNode): DatasetOutputNodeSpec {
  const d = node.data!;
  return {
    outputId: d.outputId,
    name: d.name,
    sourceDatasetId: d.sourceDatasetId,
    typeOverrides: d.typeOverrides,
    excludedColumns: d.excludedColumns,
    columnNames: d.columnNames,
    addedColumns: d.addedColumns,
    producedDatasetId: d.producedDatasetId ?? null,
    // Pass `writeMode` through as the raw string and let the
    // materialiser resolve it via `resolveWriteMode` — keeps the
    // worker tolerant of future / legacy values without coupling
    // this extractor to the catalog.
    writeMode: d.writeMode as DatasetOutputNodeSpec['writeMode'],
    writeModePrimaryKeys: d.writeModePrimaryKeys,
    expectations: d.expectations,
    // The output's chosen Warehouse coordinate → datasets.schema_id. Only the
    // schemaId matters server-side (catalog/schema names are UI display).
    warehouseSchemaId: d.warehouseDestination?.schemaId ?? null,
  };
}

function toObjectTypeOutputSpec(node: PipelineSpecNode): ObjectTypeOutputNodeSpec {
  const d = node.data!;
  return {
    outputId: d.outputId,
    name: d.name,
    sourceDatasetId: d.sourceDatasetId,
    typeOverrides: d.typeOverrides,
    excludedColumns: d.excludedColumns,
    columnNames: d.columnNames,
    addedColumns: d.addedColumns,
    producedObjectTypeId: d.producedObjectTypeId ?? null,
    iconName:    d.iconName    ?? null,
    iconColor:   d.iconColor   ?? null,
    pluralName:  d.pluralName  ?? null,
    // Same pass-through pattern as dataset: thread the raw string so
    // the materialiser can `resolveWriteMode(raw, 'object_type')` —
    // legacy specs storing `append_always` (dataset-only) on an
    // object_type get downgraded to `default` there without coupling
    // this extractor to the catalog.
    writeMode: d.writeMode as ObjectTypeOutputNodeSpec['writeMode'],
    writeModePrimaryKeys: d.writeModePrimaryKeys,
  };
}


// ──────────────────────────────────────────────────────────────────
// Spec patching — stamp deployed state back onto the canvas spec
// ──────────────────────────────────────────────────────────────────

/** Apply the post-deploy field patches to the pipeline spec. Uses
 *  `SELECT ... FOR UPDATE` so the user's autosave (which rewrites the
 *  whole `spec` JSONB) queues behind this short tx instead of clobbering
 *  the deployed-status fields. The lock only covers the few ms needed
 *  to RMW the spec — materialise work has already committed. */
async function applyDeployedPatches(
  pipelineId: string,
  patches: DeployedOutputPatch[],
): Promise<void> {
  if (patches.length === 0) return;

  await workerDb.withClient(async (client) => {
    try {
      await client.query('BEGIN');

      const { rows } = await client.query<{ spec: PipelineSpec | null }>(
        `SELECT spec FROM public.pipelines WHERE id = $1 FOR UPDATE`,
        [pipelineId],
      );
      const spec = rows[0]?.spec;
      if (!spec || !Array.isArray(spec.nodes)) {
        await client.query('ROLLBACK');
        return;
      }

      const byOutputId = new Map(patches.map((p) => [p.outputId, p]));
      let dirty = false;
      for (const node of spec.nodes) {
        if (!node || node.type !== 'pipeline_output') continue;
        const outputId = node.data?.outputId;
        if (!outputId) continue;
        const patch = byOutputId.get(outputId);
        if (!patch) continue;
        // Only set the id matching the output's kind — leaves the
        // other field untouched so a node that's been re-deployed
        // as a different kind in some far-future scenario doesn't
        // carry stale linkage.
        const nextData: Record<string, unknown> = {
          ...node.data!,
          status: 'deployed',
          deployedAt: patch.deployedAt,
        };
        if (patch.producedDatasetId)    nextData.producedDatasetId    = patch.producedDatasetId;
        if (patch.producedObjectTypeId) nextData.producedObjectTypeId = patch.producedObjectTypeId;
        node.data = nextData as typeof node.data;
        dirty = true;
      }

      if (dirty) {
        await client.query(
          `UPDATE public.pipelines SET spec = $1::jsonb WHERE id = $2`,
          [JSON.stringify(spec), pipelineId],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    }
  });
}


// ──────────────────────────────────────────────────────────────────
// Redis publish — one connection per job
// ──────────────────────────────────────────────────────────────────

function snapshot(row: DeployedRow) {
  return {
    status: row.status,
    tasks: row.tasks,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    errorMessage: row.error_message,
  };
}

async function publishSnapshot(
  pub: Redis | null,
  deploymentId: string,
  row: DeployedRow | null,
): Promise<void> {
  if (!pub || !row) return;
  await publishWithRetry(pub, deploymentId, snapshot(row));
}

/** Retry the SSE publish on transient Redis failures (network blip,
 *  brief Redis restart). The DB row IS the source of truth — SSE
 *  consumers can resync via the GET endpoint — but losing transient
 *  publishes makes the UI look frozen until the next event. Three
 *  fast attempts (50ms / 150ms / 400ms ≈ 600ms total) recover from
 *  almost every blip without delaying the deploy step. */
async function publishWithRetry(
  pub: Redis,
  deploymentId: string,
  payload: ReturnType<typeof snapshot>,
): Promise<void> {
  const delays = [50, 150, 400];
  const channel = `deploy:${deploymentId}`;
  const body = JSON.stringify(payload);
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      await pub.publish(channel, body);
      return;
    } catch (e) {
      lastError = e;
      if (attempt === delays.length) break;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
  workerLogger.warn(
    { deploymentId, ...errorContext(lastError) },
    '[PipelineDeploy] publish failed after retries (snapshot lost; SSE will recover via DB read)',
  );
}


// ──────────────────────────────────────────────────────────────────
// Per-output materialise dispatch
// ──────────────────────────────────────────────────────────────────

/** Extract structured fields from a thrown `WriteModeConfigError`
 *  so the SSE task can render an actionable CTA instead of an opaque
 *  red string. Returns `null` for any other error — those follow the
 *  generic infrastructure-failure path. Duck-typing the `name` field
 *  as a fallback covers cross-module identity edge cases (test
 *  reloads, transpiler quirks) without sacrificing safety. */
function extractConfigError(err: unknown):
  | { code: string; columns: string[] }
  | null {
  if (err instanceof WriteModeConfigError) {
    return { code: err.code, columns: err.columns };
  }
  if (
    err && typeof err === 'object'
    && (err as { name?: unknown }).name === 'WriteModeConfigError'
    && typeof (err as { code?: unknown }).code === 'string'
  ) {
    const e = err as { code: string; columns?: string[] };
    return { code: e.code, columns: e.columns ?? [] };
  }
  return null;
}

/** Extract the headline failure from a thrown `ExpectationCheckError`
 *  so the deploy task can render an actionable "expectation failed"
 *  chip. Duck-types `name` as a fallback (same cross-module-identity
 *  rationale as `extractConfigError`). Returns `null` for any other
 *  error → generic infrastructure-failure path. */
function extractExpectationError(err: unknown):
  | { expectationId: string; type: string; reason: string; columns?: string[] }
  | null {
  const fromFailures = (
    failures: Array<{ id?: unknown; type?: unknown; reason?: unknown; columns?: unknown }> | undefined,
  ) => {
    const head = failures?.[0];
    if (!head) return null;
    return {
      expectationId: typeof head.id === 'string' ? head.id : '',
      type: typeof head.type === 'string' ? head.type : 'unknown',
      reason: typeof head.reason === 'string' ? head.reason : 'An expectation was not met',
      columns: Array.isArray(head.columns) ? (head.columns as string[]) : undefined,
    };
  };
  if (err instanceof ExpectationCheckError) {
    return fromFailures(err.failures);
  }
  if (
    err && typeof err === 'object'
    && (err as { name?: unknown }).name === 'ExpectationCheckError'
  ) {
    return fromFailures((err as { failures?: never[] }).failures);
  }
  return null;
}

interface MaterialiseResult {
  /** Set for `kind='dataset'` — the new/reused dataset row id. */
  producedDatasetId?: string;
  /** Set for `kind='object_type'` — the new/reused object_type id. */
  producedObjectTypeId?: string;
  /** Row breakdown from the write strategy. Always present on a
   *  successful materialise (both dataset + object_type paths); the
   *  caller stamps it onto the matching DeployTask so the panel can
   *  surface it as chips. */
  writeResult: {
    rowsWritten: number;
    rowsSkipped: number;
    rowsPreserved: number;
  };
  /** Effective write mode the strategy ran (post-`resolveWriteMode`
   *  downgrade). String-typed at this boundary to keep the worker
   *  free of the catalog import. */
  writeMode: string;
  /** 'warn'-behavior data expectations that failed (build still
   *  succeeded). Empty for object_type outputs + clean dataset builds. */
  expectationWarnings: ExpectationWarning[];
}

async function materialiseOneOutput(
  workspaceId: string,
  pipelineProjectId: string,
  deployedBy: string,
  outputData: PipelineOutputNodeSpecData,
  outputFolderId: string | null | undefined,
  readMode: ReadMode,
): Promise<MaterialiseResult> {
  if (outputData.kind !== 'dataset' && outputData.kind !== 'object_type') {
    throw new Error(`Output "${outputData.name}": unknown output kind "${outputData.kind}"`);
  }

  // One transaction per output. A failed materialise rolls back the
  // dataset_rows DELETE + schema UPDATE for THAT output only; previously
  // succeeded outputs stay committed at their new state. The output
  // dataset row (created on first deploy) is also rolled back if the
  // very first INSERT inside it fails — so a first-deploy failure
  // leaves no orphan rows.
  //
  // Object types share the same per-output isolation but the heavy
  // writes (object_type, properties, object instances) go through
  // supabaseAdmin and don't participate in the pg transaction. The
  // pg `client` here is used only to read the source dataset / its
  // upstream schema; failures inside the object-type materialiser
  // propagate the same way (error → task=failed, deploy=failed).
  return workerDb.withClient(async (client) => {
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = '${PER_OUTPUT_TIMEOUT_MS}ms'`);

      if (outputData.kind === 'dataset') {
        const spec = toDatasetOutputSpec({ id: '', data: outputData } as PipelineSpecNode);
        const result = await materialiseDatasetOutput({
          client,
          workspaceId,
          pipelineProjectId,
          deployedBy,
          output: spec,
          outputParentId: outputFolderId,
          readMode,
        });
        await client.query('COMMIT');
        // Surface the write-strategy outcome at the deploy-worker
        // level (the materialiser already emits a per-strategy log;
        // this one ties the row breakdown back to the deploy task so
        // operators can grep by `[PipelineDeploy] output materialised`
        // and find which mode ran with what numbers per deploy.
        workerLogger.info(
          {
            outputId: spec.outputId,
            outputName: spec.name,
            writeMode: result.effectiveWriteMode,
            rowsWritten: result.writeResult.rowsWritten,
            rowsSkipped: result.writeResult.rowsSkipped,
            rowsPreserved: result.writeResult.rowsPreserved,
          },
          '[PipelineDeploy] output materialised',
        );
        return {
          producedDatasetId: result.producedDatasetId,
          writeResult: result.writeResult,
          writeMode: result.effectiveWriteMode,
          expectationWarnings: result.expectationWarnings,
        };
      }

      // kind === 'object_type'
      const spec = toObjectTypeOutputSpec({ id: '', data: outputData } as PipelineSpecNode);
      const result = await materialiseObjectTypeOutput({
        client,
        workspaceId,
        pipelineProjectId,
        deployedBy,
        output: spec,
      });
      await client.query('COMMIT');
      workerLogger.info(
        {
          outputId: spec.outputId,
          outputName: spec.name,
          writeMode: result.effectiveWriteMode,
          rowsWritten: result.writeResult.rowsWritten,
          rowsSkipped: result.writeResult.rowsSkipped,
          rowsPreserved: result.writeResult.rowsPreserved,
        },
        '[PipelineDeploy] output materialised',
      );
      return {
        producedObjectTypeId: result.producedObjectTypeId,
        writeResult: result.writeResult,
        writeMode: result.effectiveWriteMode,
        // Object-type outputs don't run dataset expectations yet.
        expectationWarnings: [],
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    }
  });
}


// ──────────────────────────────────────────────────────────────────
// Cancel polling
// ──────────────────────────────────────────────────────────────────

async function checkCancelled(deploymentId: string): Promise<boolean> {
  const status = await readStatusOnly(deploymentId);
  return status === 'cancelled';
}

async function sleepWithCancelCheck(
  deploymentId: string,
  totalMs: number,
): Promise<'continue' | 'cancelled'> {
  const slept = { v: 0 };
  while (slept.v < totalMs) {
    const slice = Math.min(CANCEL_POLL_MS, totalMs - slept.v);
    await new Promise<void>((resolve) => setTimeout(resolve, slice));
    slept.v += slice;
    if (await checkCancelled(deploymentId)) return 'cancelled';
  }
  return 'continue';
}


// ──────────────────────────────────────────────────────────────────
// Main handler
// ──────────────────────────────────────────────────────────────────

async function processDeployJob(job: Job<PipelineDeployJobData>): Promise<void> {
  const { deploymentId, pipelineId, workspaceId, selectedOutputIds } = job.data;
  workerLogger.info({ jobId: job.id, deploymentId }, '[PipelineDeploy] Job picked up');

  // Dedicated publisher for this job.
  let pub: Redis | null = null;

  // Transient checkpoint scratch written this deploy (P4b). Declared out
  // here so the reap runs on BOTH the success and the failure path.
  let createdEphemerals: EphemeralCheckpoint[] = [];
  // structuralDatasetId → frozen ephemeral snapshot id, consulted by the
  // output loop to redirect snapshot-mode reads.
  let checkpointRedirect: CheckpointRedirect = new Map();
  try {
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      pub = new Redis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
        lazyConnect: true,
        tls: redisUrl.includes('upstash.io') ? {} : undefined,
      });
      await pub.connect();
    }
  } catch (e: unknown) {
    workerLogger.warn(
      { deploymentId, ...errorContext(e) },
      '[PipelineDeploy] publisher init failed (continuing without live publish)',
    );
    pub = null;
  }

  try {
    // 1. Claim. If we can't, another worker (or a cancel race) has
    //    the row — exit cleanly.
    const claimed = await claimRow(deploymentId);
    if (!claimed) {
      workerLogger.info({ deploymentId }, '[PipelineDeploy] Row not claimable (skip)');
      return;
    }
    await publishSnapshot(pub, deploymentId, claimed);

    const deployedBy = claimed.triggered_by;
    let tasks: DeployTask[] = (claimed.tasks ?? []).map((t) =>
      t.id === 'logic' ? { ...t, state: 'running' } : t,
    );
    let row = await writeTasks(deploymentId, tasks);
    await publishSnapshot(pub, deploymentId, row);

    // 2. "Deploy logic" — load the pipeline spec + resolve each
    //    selected output node spec up front. Fast (single SELECT) but
    //    catches structural problems (deleted nodes, missing
    //    sourceDatasetId) before any heavy materialise work.
    let resolvedOutputs: PipelineOutputNodeSpecData[] = [];
    // Propagated computation mode per output (keyed by outputId). Resolved
    // from the full spec DAG so each output inherits incremental/snapshot
    // from its upstream chain — drives delta vs full reads at materialise.
    const readModeByOutputId = new Map<string, ReadMode>();
    let pipelineProjectId = '';
    {
      const pipelineRow = await loadPipelineRow(pipelineId);
      if (!pipelineRow) throw new Error('Pipeline not found');
      // Defense-in-depth: the HTTP route already validated workspace
      // before enqueueing this job, but the worker re-checks here so
      // a hostile or stale job payload (replay, mis-routed retry)
      // never reaches the materialisers with a workspace it doesn't
      // own. Throws `WorkspaceMismatchError` which the catch block
      // below treats like any other infra failure for now — Phase 4
      // could route these to a dedicated security log channel.
      assertWorkspaceMatch(
        pipelineRow.workspace_id,
        workspaceId,
        'pipeline',
      );
      pipelineProjectId = pipelineRow.project_id;

      const byOutputId = extractOutputNodes(pipelineRow.spec);
      const propagatedReadModes = propagateReadModes(
        (pipelineRow.spec?.nodes ?? []) as Parameters<typeof propagateReadModes>[0],
        (pipelineRow.spec?.edges ?? []) as Parameters<typeof propagateReadModes>[1],
      );
      const missing: string[] = [];
      for (const oid of selectedOutputIds) {
        const found = byOutputId.get(oid);
        if (!found) missing.push(oid);
        else {
          resolvedOutputs.push(found.node.data!);
          readModeByOutputId.set(oid, propagatedReadModes.get(found.node.id) ?? 'snapshot');
        }
      }
      if (missing.length > 0) {
        // The user selected outputs whose spec entries can't be
        // found at deploy time — usually means the canvas auto-save
        // hadn't flushed when they hit Deploy, or another tab
        // overwrote the spec mid-flight. List the missing ids
        // explicitly (truncated past 3 with a "+N more" tail) so
        // the deploy panel's failure label points the user at the
        // right outputs, plus a "reload the canvas" hint as the
        // canonical recovery action.
        const head = missing.slice(0, 3).join(', ');
        const tail = missing.length > 3 ? ` (+${missing.length - 3} more)` : '';
        throw new Error(
          `Pipeline spec out of sync — outputs not found: ${head}${tail}. ` +
          `Reload the canvas and try again.`,
        );
      }

      if (await checkCancelled(deploymentId)) {
        workerLogger.info({ deploymentId }, '[PipelineDeploy] Cancelled during logic step');
        return;
      }

      tasks = tasks.map((t) =>
        t.id === 'logic' ? { ...t, state: 'done' } : t,
      );
      row = await writeTasks(deploymentId, tasks);
      await publishSnapshot(pub, deploymentId, row);

      // 2c. Model pre-pass — materialise connected model nodes into
      //     their predictions datasets before the output loop, so a
      //     downstream output sourcing a model's producedDataset finds
      //     it ready. No-op when the pipeline has no connected models.
      const prePass = await runModelPrePass({
        db: supabaseAdmin,
        pipelineId,
        workspaceId,
        pipelineProjectId,
        deployedBy,
        spec: (pipelineRow.spec ?? { nodes: [], edges: [] }) as unknown as PrePassSpec,
        isCancelled: () => checkCancelled(deploymentId),
        nowIso: new Date().toISOString(),
      });

      // 2d. Model-downstream re-apply — re-materialise the transform /
      //     split / join artifacts fed (transitively) by a model's
      //     predictions dataset, so a model→transform→output chain reads
      //     the model's freshly-filled rows. The deploy worker is not a
      //     DAG executor; without this, those artifacts keep the empty
      //     output they last produced at design-time (when the model's
      //     predictions didn't exist yet) and the downstream output
      //     materialises empty. No-op when no model was materialised.
      let reappliedNodeIds: string[] = [];
      if (prePass.producedDatasetIds.length > 0) {
        const reapply = await runModelDownstreamReapply({
          pipelineId,
          workspaceId,
          appliedBy: deployedBy,
          modelOutputIds: prePass.producedDatasetIds,
          isCancelled: () => checkCancelled(deploymentId),
        });
        reappliedNodeIds = reapply.reappliedNodeIds;
      }

      // 2e. Checkpoint pre-pass (P2) — materialise each `output`-strategy
      //     checkpoint ONCE, in topological order, BEFORE the output loop,
      //     so every output sharing it reads the freshly-materialised
      //     output_dataset_id (the "materialise once, read many" win).
      //     Models are excluded — the model pre-pass (2c) already produced
      //     their predictions datasets. Dedups against the 2d re-apply.
      const buildPlan = planBuild({
        nodes: (pipelineRow.spec?.nodes ?? []) as PlanNode[],
        edges: (pipelineRow.spec?.edges ?? []) as PlanEdge[],
        selectedOutputIds,
        checkpointNodeIds: Array.isArray(pipelineRow.spec?.checkpointNodeIds)
          ? (pipelineRow.spec!.checkpointNodeIds as string[])
          : [],
        strategies: (pipelineRow.spec?.checkpointStrategies as Record<string, CheckpointStrategy> | undefined) ?? {},
      });
      // P4a: every checkpoint strategy re-applies its structural
      // output_dataset_id (the materialise-once + resume win). The
      // transient `disk`/`memory` tier — a SEPARATE, reaped dataset — is
      // P4b; until it ships, disk/memory behave like `output` (durable),
      // so the modal's DEFAULT (disk) is functional rather than a no-op.
      // Models are excluded — the model pre-pass (2c) already produced them.
      const checkpointsToMaterialise = buildPlan.checkpointJobs.filter(
        (j) => j.kind !== 'model',
      );
      if (checkpointsToMaterialise.length > 0) {
        // Seed checkpoint task rows (after `logic`, before the outputs) so
        // the deploy panel streams the shared-cut progress as it runs.
        const cpTasks: DeployTask[] = checkpointsToMaterialise.map((j) => ({
          id: `checkpoint:${j.nodeId}`,
          label: `Checkpoint: ${j.label}`,
          state: 'pending',
        }));
        tasks = [tasks[0], ...cpTasks, ...tasks.slice(1)];
        row = await writeTasks(deploymentId, tasks);
        await publishSnapshot(pub, deploymentId, row);

        await runCheckpointPrePass({
          pipelineId,
          workspaceId,
          appliedBy: deployedBy,
          orderedNodeIds: checkpointsToMaterialise.map((j) => j.nodeId),
          alreadyReapplied: new Set(reappliedNodeIds),
          isCancelled: () => checkCancelled(deploymentId),
          onTask: async (nodeId, state) => {
            tasks = tasks.map((t) => (t.id === `checkpoint:${nodeId}` ? { ...t, state } : t));
            row = await writeTasks(deploymentId, tasks);
            await publishSnapshot(pub, deploymentId, row);
          },
        });

        // 2e.b — P4b transient tier. For disk/memory checkpoints, clone the
        // freshly re-applied structural rows into a frozen `kind='checkpoint'`
        // snapshot and redirect the build's snapshot-mode reads to it (build
        // isolation). `output` checkpoints stay durable (no snapshot, no
        // reap). Best-effort: a clone failure falls back to the structural
        // read. The reap runs post-build (see reapDeployCheckpoints).
        const transientCheckpoints = checkpointsToMaterialise
          .filter((j) => isTransientStrategy(j.strategy))
          .map((j) => ({ nodeId: j.nodeId, strategy: j.strategy }));
        if (transientCheckpoints.length > 0) {
          const eph = await materialiseEphemeralCheckpoints({
            pipelineId,
            workspaceId,
            deploymentId,
            appliedBy: deployedBy,
            transient: transientCheckpoints,
          });
          checkpointRedirect = eph.redirect;
          createdEphemerals = eph.created;
        }
      }
    }

    // 3. Build outputs — materialise one at a time, flipping each
    //    output's own task row through pending → running → done.
    //    Failures throw out of the loop so the catch below marks the
    //    deploy as failed; outputs already materialised stay committed
    //    at their new state (per-output transactions) — matches the
    //    Foundry "partial build" semantics.
    const deployedPatches: DeployedOutputPatch[] = [];
    for (let i = 0; i < resolvedOutputs.length; i += 1) {
      if (await checkCancelled(deploymentId)) {
        workerLogger.info(
          { deploymentId, atIndex: i },
          '[PipelineDeploy] Cancelled during build loop',
        );
        // Persist whatever did succeed so the canvas reflects partial
        // state on next reload. Same retry policy as the success path —
        // cancellation is racy by nature, so transient lock contention
        // is normal here.
        if (deployedPatches.length > 0) {
          await runWithPatchRetry(
            () => applyDeployedPatches(pipelineId, deployedPatches),
            {
              pipelineId,
              onRetry: (attempt, err) => workerLogger.warn(
                { deploymentId, attempt, ...errorContext(err) },
                '[PipelineDeploy] spec-patch retry (cancel path)',
              ),
            },
          ).catch((e) =>
            workerLogger.warn(
              { deploymentId, ...errorContext(e) },
              '[PipelineDeploy] applyDeployedPatches (cancel path) failed after retries',
            ),
          );
        }
        return;
      }

      const output = resolvedOutputs[i];
      const taskId = outputTaskId(output.outputId);

      // Flip this output's row to running before the heavy work — the
      // panel reads from the SSE snapshot and lights up the spinner
      // next to this output's name + kind icon.
      tasks = tasks.map((t) => (t.id === taskId ? { ...t, state: 'running' } : t));
      row = await writeTasks(deploymentId, tasks);
      await publishSnapshot(pub, deploymentId, row);

      const outputReadMode = readModeByOutputId.get(output.outputId) ?? 'snapshot';
      // P4b: when this output reads directly from a transient checkpoint,
      // route the (snapshot-mode) read to the frozen ephemeral snapshot so
      // the build is isolated from concurrent design-time Applies. A no-op
      // when there's no redirect for this source / the output is incremental.
      const effectiveSource = redirectedSource(
        output.sourceDatasetId, checkpointRedirect, outputReadMode,
      );
      const outputForBuild = effectiveSource === output.sourceDatasetId
        ? output
        : { ...output, sourceDatasetId: effectiveSource };

      let mResult: MaterialiseResult;
      try {
        mResult = await materialiseOneOutput(
          workspaceId, pipelineProjectId, deployedBy, outputForBuild, job.data.outputFolderId,
          outputReadMode,
        );
      } catch (err) {
        // Surface `WriteModeConfigError` (and any future config-tier
        // error) as structured task fields so the panel can render
        // an actionable "Fix in popover" CTA. Anything else falls
        // through to the outer catch block where it becomes a
        // generic infrastructure failure (deploy = failed).
        const cfg = extractConfigError(err);
        if (cfg) {
          tasks = tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  state: 'failed' as const,
                  errorCode: cfg.code,
                  errorColumns: cfg.columns,
                }
              : t,
          );
          row = await writeTasks(deploymentId, tasks);
          await publishSnapshot(pub, deploymentId, row);
        } else {
          // A failed 'fail'-behavior data expectation. The output rolled
          // back (no rows committed); stamp the structured failure so the
          // panel renders the "expectation failed" CTA instead of a raw
          // red string.
          const exp = extractExpectationError(err);
          if (exp) {
            tasks = tasks.map((t) =>
              t.id === taskId
                ? {
                    ...t,
                    state: 'failed' as const,
                    errorCode: 'expectation_failed',
                    errorColumns: exp.columns ?? [],
                    expectationFailure: exp,
                  }
                : t,
            );
            row = await writeTasks(deploymentId, tasks);
            await publishSnapshot(pub, deploymentId, row);
          }
        }
        throw err;
      }

      const { producedDatasetId, producedObjectTypeId, writeResult, writeMode, expectationWarnings } = mResult;
      deployedPatches.push({
        outputId: output.outputId,
        producedDatasetId,
        producedObjectTypeId,
        deployedAt: new Date().toISOString(),
      });

      tasks = tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              state: 'done',
              producedDatasetId,
              producedObjectTypeId,
              writeResult,
              writeMode,
              ...(expectationWarnings.length > 0 ? { expectationWarnings } : {}),
            }
          : t,
      );
      row = await writeTasks(deploymentId, tasks);
      await publishSnapshot(pub, deploymentId, row);
    }

    // 4. Stamp the canvas spec with the deployed state for every output
    //    we just built. Single short tx with FOR UPDATE on pipelines so
    //    the user's autosave queues behind it instead of clobbering the
    //    patched fields. Wrapped in bounded exponential backoff so a
    //    transient deadlock with the user's autosave PATCH doesn't lose
    //    the deployed-state stamps. On terminal failure the artifacts
    //    still exist (materialise committed before we got here); we
    //    flag the tasks so the panel can warn the user.
    try {
      await runWithPatchRetry(
        () => applyDeployedPatches(pipelineId, deployedPatches),
        {
          pipelineId,
          onRetry: (attempt, err) => workerLogger.warn(
            { deploymentId, attempt, ...errorContext(err) },
            '[PipelineDeploy] spec-patch retry',
          ),
        },
      );
    } catch (patchErr: unknown) {
      workerLogger.error(
        { deploymentId, ...errorContext(patchErr) },
        '[PipelineDeploy] spec-patch failed after retries — artifacts exist but spec is stale',
      );
      const patchedOutputIds = new Set(deployedPatches.map((p) => p.outputId));
      tasks = tasks.map((t) => {
        if (t.state !== 'done') return t;
        const outputId = t.id.startsWith('output:') ? t.id.slice('output:'.length) : null;
        if (!outputId || !patchedOutputIds.has(outputId)) return t;
        return { ...t, specPatchFailed: true };
      });
    }

    // 5. Finalise — tasks are already at their per-output `done` state.
    row = await finalise(deploymentId, 'success', tasks, null);
    await publishSnapshot(pub, deploymentId, row);
    // P4b: keep this deploy's `disk` snapshot for resume, prune superseded
    // deploys', discard `memory`. Never throws (cron is the net).
    await reapDeployCheckpoints({ pipelineId, deploymentId, created: createdEphemerals, status: 'success' });
    workerLogger.info(
      { deploymentId, outputs: deployedPatches.length },
      '[PipelineDeploy] ✅ Success',
    );
  } catch (err: unknown) {
    // Failure path — try to write a coherent final snapshot.
    workerLogger.error(
      { deploymentId, ...errorContext(err) },
      '[PipelineDeploy] Failed',
    );
    // P4b: a failed build's transient scratch is worthless — discard all of
    // it (disk + memory). Never throws.
    await reapDeployCheckpoints({ pipelineId, deploymentId, created: createdEphemerals, status: 'failed' });
    try {
      const current = await fetchRow(deploymentId);
      if (current && current.status !== 'cancelled' && current.status !== 'success' && current.status !== 'failed') {
        const tasks = (current.tasks ?? []).map((t) =>
          t.state === 'running' || t.state === 'pending' ? { ...t, state: 'failed' as const } : t,
        );
        const final = await finalise(deploymentId, 'failed', tasks, errorContext(err).errorMessage || 'Deploy failed');
        await publishSnapshot(pub, deploymentId, final);
      }
    } catch {
      // Best-effort cleanup; the DB row may already reflect cancel.
    }
  } finally {
    if (pub) {
      try { pub.disconnect(); } catch { /* ignore */ }
    }
  }
}


// ──────────────────────────────────────────────────────────────────
// Worker lifecycle
// ──────────────────────────────────────────────────────────────────

let deployWorker: Worker | null = null;

export function startDeployWorker(): Worker {
  deployWorker = new Worker<PipelineDeployJobData>(
    QUEUE_NAMES.PIPELINE_DEPLOY,
    async (job) => processDeployJob(job),
    {
      connection: createRedisConnection(),
      concurrency: Number(process.env.PIPELINE_DEPLOY_CONCURRENCY ?? 3),
    },
  );

  deployWorker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, '[PipelineDeploy] Job completed');
  });

  deployWorker.on('failed', (job, err) => {
    workerLogger.error(
      { jobId: job?.id, ...errorContext(err) },
      '[PipelineDeploy] Job failed',
    );
  });

  workerLogger.info('🚀 [PipelineDeploy] Worker started');
  return deployWorker;
}

export async function stopDeployWorker(): Promise<void> {
  if (deployWorker) {
    await deployWorker.close();
    deployWorker = null;
  }
}
