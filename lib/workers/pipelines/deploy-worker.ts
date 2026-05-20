// lib/workers/pipelines/deploy-worker.ts
//
// BullMQ wiring for the pipeline deploy worker. Phase A scope:
//   1. Claim the `deployed_pipelines` row (idempotent state guard).
//   2. Load the pipeline spec, extract the selected output node specs
//      ("Deploy logic" task — the conceptual prep step).
//   3. Per output, dispatch by kind:
//        dataset      → real INSERT-SELECT materialisation
//        object_type  → not yet — surfaces as task failure
//        time_series  → not yet — surfaces as task failure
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
  outputKind?: 'dataset' | 'object_type' | 'time_series';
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
  kind: 'dataset' | 'object_type' | 'time_series';
  name: string;
  sourceDatasetId: string;
  typeOverrides?: Record<string, string>;
  excludedColumns?: string[];
  columnNames?: Record<string, string>;
  addedColumns?: Array<{ name: string; type: string }>;
  producedDatasetId?: string | null;
  producedObjectTypeId?: string | null;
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
  try {
    await pub.publish(`deploy:${deploymentId}`, JSON.stringify(snapshot(row)));
  } catch (e: any) {
    workerLogger.warn(
      { deploymentId, error: e?.message },
      '[PipelineDeploy] publish failed (snapshot lost; SSE will recover via DB read)',
    );
  }
}


// ──────────────────────────────────────────────────────────────────
// Per-output materialise dispatch
// ──────────────────────────────────────────────────────────────────

interface MaterialiseResult {
  /** Set for `kind='dataset'` — the new/reused dataset row id. */
  producedDatasetId?: string;
  /** Set for `kind='object_type'` — the new/reused object_type id. */
  producedObjectTypeId?: string;
}

async function materialiseOneOutput(
  workspaceId: string,
  pipelineProjectId: string,
  deployedBy: string,
  outputData: PipelineOutputNodeSpecData,
  outputFolderId: string | null | undefined,
): Promise<MaterialiseResult> {
  if (outputData.kind === 'time_series') {
    throw new Error(
      `Output "${outputData.name}": time series deploys are not yet supported (Phase C).`,
    );
  }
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
        });
        await client.query('COMMIT');
        return { producedDatasetId: result.producedDatasetId };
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
      return { producedObjectTypeId: result.producedObjectTypeId };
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
  } catch (e: any) {
    workerLogger.warn(
      { deploymentId, error: e?.message },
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
    let pipelineProjectId = '';
    {
      const pipelineRow = await loadPipelineRow(pipelineId);
      if (!pipelineRow) throw new Error('Pipeline not found');
      if (pipelineRow.workspace_id !== workspaceId) {
        throw new Error('Pipeline does not belong to this workspace');
      }
      pipelineProjectId = pipelineRow.project_id;

      const byOutputId = extractOutputNodes(pipelineRow.spec);
      const missing: string[] = [];
      for (const oid of selectedOutputIds) {
        const found = byOutputId.get(oid);
        if (!found) missing.push(oid);
        else resolvedOutputs.push(found.node.data!);
      }
      if (missing.length > 0) {
        throw new Error(
          `Pipeline spec missing output nodes: ${missing.slice(0, 3).join(', ')}` +
          (missing.length > 3 ? ` (+${missing.length - 3} more)` : ''),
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
        // state on next reload.
        if (deployedPatches.length > 0) {
          await applyDeployedPatches(pipelineId, deployedPatches).catch((e) =>
            workerLogger.warn(
              { deploymentId, error: e?.message },
              '[PipelineDeploy] applyDeployedPatches (cancel path) failed',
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

      const { producedDatasetId, producedObjectTypeId } = await materialiseOneOutput(
        workspaceId, pipelineProjectId, deployedBy, output, job.data.outputFolderId,
      );
      deployedPatches.push({
        outputId: output.outputId,
        producedDatasetId,
        producedObjectTypeId,
        deployedAt: new Date().toISOString(),
      });

      tasks = tasks.map((t) =>
        t.id === taskId
          ? { ...t, state: 'done', producedDatasetId, producedObjectTypeId }
          : t,
      );
      row = await writeTasks(deploymentId, tasks);
      await publishSnapshot(pub, deploymentId, row);
    }

    // 4. Stamp the canvas spec with the deployed state for every output
    //    we just built. Single short tx with FOR UPDATE on pipelines so
    //    the user's autosave queues behind it instead of clobbering the
    //    patched fields.
    await applyDeployedPatches(pipelineId, deployedPatches);

    // 5. Finalise — tasks are already at their per-output `done` state.
    row = await finalise(deploymentId, 'success', tasks, null);
    await publishSnapshot(pub, deploymentId, row);
    workerLogger.info(
      { deploymentId, outputs: deployedPatches.length },
      '[PipelineDeploy] ✅ Success',
    );
  } catch (err: any) {
    // Failure path — try to write a coherent final snapshot.
    workerLogger.error(
      { deploymentId, error: err?.message },
      '[PipelineDeploy] Failed',
    );
    try {
      const current = await fetchRow(deploymentId);
      if (current && current.status !== 'cancelled' && current.status !== 'success' && current.status !== 'failed') {
        const tasks = (current.tasks ?? []).map((t) =>
          t.state === 'running' || t.state === 'pending' ? { ...t, state: 'failed' as const } : t,
        );
        const final = await finalise(deploymentId, 'failed', tasks, err?.message ?? 'Deploy failed');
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
      { jobId: job?.id, error: err.message },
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
