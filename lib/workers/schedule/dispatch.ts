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
import { workerLogger } from '@/lib/logger';
import type { BuildPlanNode } from '@/lib/schedules/buildSet';

export interface DispatchCtx { workspaceId: string; runId: string; scheduleId: string }

export interface ChildDescriptor {
  nodeId: string;
  type: string;
  queue: string;
  jobId: string;
  statusTable: 'deployed_pipelines' | 'table_export_runs';
}

export type DispatchResult =
  | { ok: true; child: ChildDescriptor }
  | { ok: false; errorCode: string; errorMessage: string };

export type ChildOutcome = { status: 'succeeded' | 'failed'; errorCode?: string; errorMessage?: string };

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Dispatch one buildable node to its existing build queue. */
export async function dispatchNode(ctx: DispatchCtx, node: BuildPlanNode): Promise<DispatchResult> {
  try {
    if (node.type === 'table_export') return await dispatchTableExport(ctx, node);
    if (node.type === 'dataset') return await dispatchDataset(ctx, node);
    // sync (F2), training_run/trained_model (F3), media_set, unstructured_dataset → no build path.
    return { ok: false, errorCode: 'unbuildable_type', errorMessage: `'${node.type}' has no schedule build path` };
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

// ── dataset (pipeline output) → PIPELINE_DEPLOY (mirrors POST /pipelines/[id]/deploy) ──
async function dispatchDataset(ctx: DispatchCtx, node: BuildPlanNode): Promise<DispatchResult> {
  const { data: ds } = await supabaseAdmin
    .from('datasets')
    .select('id, service, metadata, sync_file_id')
    .eq('id', node.id)
    .eq('workspace_id', ctx.workspaceId)
    .maybeSingle();
  if (!ds) return { ok: false, errorCode: 'target_not_in_lineage', errorMessage: 'dataset not found' };

  const outputId = (ds.metadata as any)?.pipeline_output_id as string | undefined;
  if (!outputId) {
    // A synced dataset (sync_file_id set) builds via its sync — deferred to F2.
    // A plain uploaded dataset has no build path at all.
    return { ok: false, errorCode: 'unbuildable_type', errorMessage: ds.sync_file_id ? 'synced dataset (sync build is F2)' : 'dataset has no producing pipeline' };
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
