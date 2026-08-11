// lib/workers/schedule/dispatch.ts
// ═══════════════════════════════════════════════════════════════════
// Per-node dispatch for the schedule engine. The engine is an ORCHESTRATOR:
// it resolves each build-set node to an EXISTING build job (pipeline deploy /
// table export) and tracks it to completion. Canonical child state lives in
// the child's own *_runs table; we poll + normalise it.
//
// F1 dispatch: dataset (pipeline output) → PIPELINE_DEPLOY; table_export →
// table-export. Everything else (sync = F2, classical model = F3, media_set /
// unstructured / plain dataset) is `unbuildable_type` — surfaced, never silent.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { getPipelineDeployQueue, getTableExportQueue } from '@/lib/queues/definitions';
import { getPollingQueue } from '@/lib/queues/polling-definitions';
import { workerLogger } from '@/lib/logger';
import type { BuildPlanNode } from '@/lib/schedules/buildSet';

export interface DispatchCtx { workspaceId: string; runId: string; scheduleId: string }

export interface ChildDescriptor {
  nodeId: string;
  type: string;
  queue: string;
  jobId: string;
  statusTable: 'deployed_pipelines' | 'table_export_runs' | 'dataset_sync';
}

export type DispatchResult =
  | { ok: true; noop?: false; child: ChildDescriptor }
  | { ok: true; noop: true; reason: string }
  | { ok: false; errorCode: string; errorMessage: string };

export type ChildOutcome = { status: 'succeeded' | 'failed'; errorCode?: string; errorMessage?: string };

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Why a node type has no schedule build path yet — honest, actionable copy.
 *  These are types that CAN be a target (canBeTarget) but whose dispatch isn't
 *  implemented in this phase. Datos primero: models + media land in a later phase. */
function unbuildableReason(type: string): string {
  switch (type) {
    case 'training_run':
    case 'trained_model':
    case 'model':
      return `Scheduled model (re)training isn't available yet — building '${type}' targets is coming in a later phase.`;
    case 'media_set':
    case 'unstructured_dataset':
      return `'${type}' targets can't be built on a schedule yet (no scheduled ingestion path).`;
    case 'sync':
      return `A sync is an ingestion mechanism, not a build target — schedule the dataset it produces instead.`;
    default:
      return `'${type}' has no schedule build path.`;
  }
}

/** Dispatch one buildable node to its existing build queue. */
export async function dispatchNode(ctx: DispatchCtx, node: BuildPlanNode): Promise<DispatchResult> {
  try {
    if (node.type === 'table_export') return await dispatchTableExport(ctx, node);
    if (node.type === 'dataset') return await dispatchDataset(ctx, node);
    // sync (F2), training_run/trained_model (F3), media_set, unstructured_dataset → no build path yet.
    return { ok: false, errorCode: 'unbuildable_type', errorMessage: unbuildableReason(node.type) };
  } catch (e: any) {
    return { ok: false, errorCode: 'infra', errorMessage: e?.message ?? 'dispatch failed' };
  }
}

// ── table_export → table-export queue (mirrors POST /api/table-exports/run) ──
async function dispatchTableExport(ctx: DispatchCtx, node: BuildPlanNode): Promise<DispatchResult> {
  // The node id is the table_export's project_files id (= table_exports.file_id).
  const { data: exp } = await supabaseAdmin
    .from('table_exports')
    .select('id, export_mode, destination_schema, destination_table, dataset_name')
    .eq('file_id', node.id)
    .eq('workspace_id', ctx.workspaceId)
    .maybeSingle();
  if (!exp) return { ok: false, errorCode: 'unbuildable_type', errorMessage: 'export not found' };

  const destination = exp.destination_schema && exp.destination_table
    ? `${exp.destination_schema}.${exp.destination_table}`
    : (exp.destination_table || null);

  const { data: run, error: runErr } = await supabaseAdmin
    .from('table_export_runs')
    .insert({
      export_id: exp.id,
      workspace_id: ctx.workspaceId,
      status: 'queued',
      export_mode: exp.export_mode,
      destination,
      dataset_name: exp.dataset_name,
      triggered_by: `schedule-run:${ctx.runId}`,
    })
    .select('id')
    .single();
  if (runErr || !run) return { ok: false, errorCode: 'infra', errorMessage: runErr?.message ?? 'run insert failed' };

  await getTableExportQueue().add('run', { runId: run.id, exportId: exp.id }, { jobId: run.id });
  return { ok: true, child: { nodeId: node.id, type: node.type, queue: 'table-export', jobId: run.id, statusTable: 'table_export_runs' } };
}

// ── dataset dispatch. Three shapes:
//    • pipeline output (service='pipeline_output') → PIPELINE_DEPLOY.
//    • synced dataset AS the target → re-run its sync (Fase 3).
//    • raw/synced source that's only a target's UPSTREAM → transparent no-op
//      (read as-is). Foundry treats raw sources as inputs, not build steps; and
//      re-syncing every export's upstream would surprise (esp. update triggers
//      that already fired because the sync ran). A plain upload as target has no
//      build path → visible `unbuildable_type`. ──
async function dispatchDataset(ctx: DispatchCtx, node: BuildPlanNode): Promise<DispatchResult> {
  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, service, sync_file_id, file_id')
    .eq('id', node.id)
    .eq('workspace_id', ctx.workspaceId)
    .maybeSingle();
  if (dsErr) return { ok: false, errorCode: 'infra', errorMessage: `dataset lookup failed: ${dsErr.message}` };
  if (!ds) {
    return node.isTarget
      ? { ok: false, errorCode: 'target_not_in_lineage', errorMessage: 'dataset not found' }
      : { ok: true, noop: true, reason: 'upstream dataset not found — treated as source boundary' };
  }

  // The producing output id lives on the dataset's project_files row metadata,
  // NOT on `datasets` (which has no metadata column). Only pipeline outputs
  // (service='pipeline_output') carry one.
  let outputId: string | undefined;
  if (ds.service === 'pipeline_output' && ds.file_id) {
    const { data: pf } = await supabaseAdmin
      .from('project_files')
      .select('metadata')
      .eq('id', ds.file_id)
      .maybeSingle();
    outputId = (pf?.metadata as any)?.pipeline_output_id as string | undefined;
  }

  if (!outputId) {
    // Not a pipeline output → raw/synced source.
    if (node.isTarget) {
      // Building a synced dataset = re-running its sync. A plain upload (no sync) has no build path.
      if (ds.sync_file_id) return await dispatchSyncedDataset(ctx, node, ds.sync_file_id, ds.service);
      return { ok: false, errorCode: 'unbuildable_type', errorMessage: 'dataset has no producing pipeline' };
    }
    // Upstream source (not the target) → transparent boundary, read as-is.
    return { ok: true, noop: true, reason: ds.sync_file_id ? 'synced source — read as-is' : 'source dataset — read as-is' };
  }

  // Resolve the producing pipeline by scanning specs for the pipeline_output node.
  const { data: pipelines } = await supabaseAdmin
    .from('pipelines')
    .select('id, spec')
    .eq('workspace_id', ctx.workspaceId);
  let pipelineId: string | null = null;
  let outName = node.id;
  let outKind: string | undefined;
  for (const p of (pipelines || [])) {
    for (const n of ((p.spec as any)?.nodes ?? [])) {
      if (n?.type === 'pipeline_output' && n?.data?.outputId === outputId) {
        pipelineId = p.id;
        outName = n.data?.name || outName;
        outKind = n.data?.kind;
        break;
      }
    }
    if (pipelineId) break;
  }
  if (!pipelineId) return { ok: false, errorCode: 'unbuildable_type', errorMessage: 'no pipeline produces this output' };

  const tasks = [
    { id: 'logic', label: 'Deploy pipeline logic', state: 'pending' },
    { id: `output:${outputId}`, label: outName, state: 'pending', ...(outKind ? { outputKind: outKind } : {}) },
  ];

  const { data: deployed, error: insErr } = await supabaseAdmin
    .from('deployed_pipelines')
    .insert({
      pipeline_id: pipelineId,
      workspace_id: ctx.workspaceId,
      status: 'pending',
      selected_output_ids: [outputId],
      tasks,
      triggered_by: `schedule-run:${ctx.runId}`,
    })
    .select('id')
    .single();
  if (insErr || !deployed) return { ok: false, errorCode: 'infra', errorMessage: insErr?.message ?? 'deploy insert failed' };

  await getPipelineDeployQueue().add(
    'deploy',
    { deploymentId: deployed.id, pipelineId, workspaceId: ctx.workspaceId, selectedOutputIds: [outputId], outputFolderId: undefined },
    { jobId: deployed.id },
  );
  return { ok: true, child: { nodeId: node.id, type: node.type, queue: 'pipeline-deploy', jobId: deployed.id, statusTable: 'deployed_pipelines' } };
}

// ── synced dataset (explicit target) → re-run its sync on the per-service
//    *-polling queue ("building a synced dataset = re-running its sync"). Syncs
//    have no run-status table, so the child is tracked via its BullMQ job's
//    terminal state (the polling queue retains completed jobs 24h). ──
const POLLING_SERVICES = new Set(['oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb', 'hubspot', 'excel', 'azure']);

async function dispatchSyncedDataset(ctx: DispatchCtx, node: BuildPlanNode, syncFileId: string, service: string | null): Promise<DispatchResult> {
  if (!service || !POLLING_SERVICES.has(service)) {
    return { ok: false, errorCode: 'unbuildable_type', errorMessage: `no polling queue for service '${service ?? 'unknown'}'` };
  }
  // The sync file (file_items kind='sync') carries the credential + owner —
  // the credential id is a metaobject key (metadata.credentialId), not a column.
  const { data: syncFile } = await supabaseAdmin
    .from('file_items').select('metadata, created_by').eq('id', syncFileId).maybeSingle();
  if (!syncFile) return { ok: false, errorCode: 'unbuildable_type', errorMessage: 'synced dataset has no sync file' };
  const credentialId = ((syncFile as any).metadata?.credentialId as string | undefined) ?? null;
  const userId = (syncFile as any).created_by as string | null;
  if (!credentialId) return { ok: false, errorCode: 'unbuildable_type', errorMessage: 'sync is missing its credential' };

  const queueName = `${service}-polling`;
  const bucket = Math.floor(Date.now() / 60_000);
  const jobId = `schedule-sync-${syncFileId}-${bucket}`; // per-minute dedup; distinct from the polling scheduler's `incremental-sync-*`
  await getPollingQueue(queueName).add(
    `${service}-sync-${syncFileId}`,
    { userId, credentialId, syncFileId, serviceType: service, jobType: 'incremental_sync', triggeredAt: new Date().toISOString() },
    { jobId, priority: 3 },
  );
  return { ok: true, child: { nodeId: node.id, type: node.type, queue: queueName, jobId, statusTable: 'dataset_sync' } };
}

// ── Track a dispatched child to a terminal state ──
// deployed_pipelines: success token is 'success'; table_export_runs: 'succeeded'.
function normalizeStatus(table: ChildDescriptor['statusTable'], status: string | null | undefined): 'succeeded' | 'failed' | 'pending' {
  const okToken = table === 'deployed_pipelines' ? 'success' : 'succeeded';
  if (status === okToken) return 'succeeded';
  if (status === 'failed' || status === 'cancelled') return 'failed';
  return 'pending';
}

export async function pollChildToTerminal(
  child: ChildDescriptor,
  opts?: { timeoutMs?: number; intervalMs?: number },
): Promise<ChildOutcome> {
  const timeoutMs = opts?.timeoutMs ?? 30 * 60_000;
  const intervalMs = opts?.intervalMs ?? 3_000;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Sync children have no run-status table — track the BullMQ job instead.
    if (child.statusTable === 'dataset_sync') {
      const job = await getPollingQueue(child.queue).getJob(child.jobId);
      if (job) {
        if (await job.isFailed()) return { status: 'failed', errorCode: 'sync_failed', errorMessage: (job.failedReason || 'sync failed').slice(0, 500) };
        if (await job.isCompleted()) return { status: 'succeeded' };
      } else {
        // The polling queue retains completed jobs 24h, so a missing job within
        // the poll window means it completed-and-was-pruned (or never enqueued) —
        // treat as done rather than spinning to a false timeout failure.
        return { status: 'succeeded' };
      }
      await sleep(intervalMs);
      continue;
    }

    const { data } = await supabaseAdmin
      .from(child.statusTable)
      .select('status, error_message, error_code')
      .eq('id', child.jobId)
      .maybeSingle();
    const norm = normalizeStatus(child.statusTable, (data as any)?.status);
    if (norm === 'succeeded') return { status: 'succeeded' };
    if (norm === 'failed') {
      return { status: 'failed', errorCode: (data as any)?.error_code ?? 'child_failed', errorMessage: (data as any)?.error_message ?? 'child build failed' };
    }
    await sleep(intervalMs);
  }
  workerLogger.warn({ child }, '[ScheduleRun] child build timed out');
  return { status: 'failed', errorCode: 'timeout', errorMessage: 'child build did not reach a terminal state in time' };
}
