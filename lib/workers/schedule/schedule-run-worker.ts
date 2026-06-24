// lib/workers/schedule/schedule-run-worker.ts
// ═══════════════════════════════════════════════════════════════════
// Schedule execution worker. Consumes QUEUE_NAMES.SCHEDULE_RUN.
//
//   • time trigger  → repeatable job (no runId): the worker mints a run row
//                     after an overlap check (skip-with-guard).
//   • manual        → API pre-inserts a 'queued' run; the worker claims it.
//
// Then: load the schedule (must be active) → build the workspace-scoped
// relation index → resolveBuildSet → dispatch in topological order, gating
// each node on its in-plan parents SUCCEEDING → track each child to a terminal
// state → roll up a TRUE succeeded/failed onto schedule_runs (Victor: track-to-
// completion; bad targets fail the whole run — error visible).
//
// All DB via supabaseAdmin (service-role): the worker has no Clerk JWT, and
// service-role bypasses RLS so inserts/updates aren't blocked. Tenancy is
// enforced by threading workspace_id through every query.
// ═══════════════════════════════════════════════════════════════════

import { Worker } from 'bullmq';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { createRedisConnection } from '@/lib/queues/redis';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { buildRelationIndex } from '@/lib/lineage/relationIndex';
import { resolveBuildSet, type ResourceRef } from '@/lib/schedules/buildSet';
import { reconcileScheduleRepeatables } from '@/lib/schedules/repeatable';
import { dispatchNode, pollChildToTerminal } from './dispatch';

export interface ScheduleRunJobData {
  /** Present for manual runs (API pre-inserted a 'queued' row). Absent for a
   *  repeatable time fire — the worker mints the run row itself. */
  runId?: string;
  scheduleId: string;
  workspaceId: string;
  triggeredBy: string; // 'time' | 'manual:<userId>' | 'update'
}

const nowIso = () => new Date().toISOString();

function asRefs(v: unknown): ResourceRef[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is any => !!r && typeof r === 'object' && typeof r.id === 'string')
    .map(r => ({ id: r.id, type: String(r.type ?? ''), name: r.name ? String(r.name) : undefined }));
}

interface MarkFields {
  build_type?: string;
  build_set?: unknown;
  child_jobs?: unknown;
  error_code?: string;
  error_message?: string;
  error_columns?: unknown;
}

async function markRun(runId: string, status: 'succeeded' | 'failed' | 'skipped', fields: MarkFields = {}): Promise<void> {
  await supabaseAdmin
    .from('schedule_runs')
    .update({
      status,
      finished_at: nowIso(),
      build_type: fields.build_type ?? null,
      build_set: fields.build_set ?? null,
      child_jobs: fields.child_jobs ?? null,
      error_code: fields.error_code ?? null,
      error_message: fields.error_message ?? null,
      error_columns: fields.error_columns ?? null,
    })
    .eq('id', runId);
}

async function updateChildJobs(runId: string, childJobs: unknown): Promise<void> {
  await supabaseAdmin.from('schedule_runs').update({ child_jobs: childJobs }).eq('id', runId);
}

/** Resolve each artifact id → its owning project_id, probing the tables that
 *  carry one (project_files → datasets → object_types). Mirrors
 *  /api/schedules/resolve-projects but server-side via supabaseAdmin, scoped to
 *  the workspace. Used to enforce a 'project'-scoped schedule's build filter. */
async function resolveProjectsByArtifact(ids: string[], workspaceId: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!ids.length) return map;

  const { data: pf } = await supabaseAdmin.from('project_files').select('id, project_id').in('id', ids).eq('workspace_id', workspaceId);
  for (const r of (pf || [])) if ((r as any).project_id) map.set(r.id, (r as any).project_id);

  let rest = ids.filter(id => !map.has(id));
  if (rest.length) {
    const { data: ds } = await supabaseAdmin.from('datasets').select('id, project_id').in('id', rest).eq('workspace_id', workspaceId);
    for (const r of (ds || [])) if ((r as any).project_id) map.set(r.id, (r as any).project_id);
  }

  rest = ids.filter(id => !map.has(id));
  if (rest.length) {
    // object_types may not carry project_id in every deployment — guard it.
    try {
      const { data: ot, error } = await supabaseAdmin.from('object_types').select('id, project_id').in('id', rest);
      if (!error) for (const r of (ot || [])) if ((r as any).project_id) map.set(r.id, (r as any).project_id);
    } catch { /* no project_id on object_types — skip */ }
  }
  return map;
}

/** Claim a manual run (queued→running), or mint+claim a time run after an
 *  overlap guard. Returns the runId to process, or null to skip cleanly. */
async function ensureRun(data: ScheduleRunJobData): Promise<string | null> {
  if (data.runId) {
    const { data: claimed } = await supabaseAdmin
      .from('schedule_runs')
      .update({ status: 'running', started_at: nowIso() })
      .eq('id', data.runId)
      .eq('status', 'queued')
      .select('id');
    return (claimed && claimed.length > 0) ? data.runId : null; // already claimed → skip
  }

  // Time fire: overlap guard — never run two concurrent runs for one schedule.
  const { data: inflight } = await supabaseAdmin
    .from('schedule_runs')
    .select('id')
    .eq('schedule_id', data.scheduleId)
    .in('status', ['queued', 'running'])
    .limit(1);
  if (inflight && inflight.length > 0) {
    workerLogger.info({ scheduleId: data.scheduleId }, '[ScheduleRun] overlap guard — a run is already in flight, skipping');
    return null;
  }

  const { data: run, error } = await supabaseAdmin
    .from('schedule_runs')
    .insert({
      schedule_id: data.scheduleId,
      workspace_id: data.workspaceId,
      status: 'running',
      started_at: nowIso(),
      triggered_by: data.triggeredBy,
    })
    .select('id')
    .single();
  if (error || !run) {
    workerLogger.error({ scheduleId: data.scheduleId, error: error?.message }, '[ScheduleRun] failed to mint run row');
    return null;
  }
  return run.id;
}

/** Process one schedule run. Exported so smoke tests / future triggers can
 *  invoke the engine in-process, bypassing the queue. The BullMQ worker callback
 *  just forwards `job.data` here. */
export async function processScheduleRun(data: ScheduleRunJobData): Promise<void> {
  const runId = await ensureRun(data);
  if (!runId) return;

  try {
    const { data: sched } = await supabaseAdmin
      .from('schedules')
      .select('id, workspace_id, state, build_type, scope, targets, excluded, config, paused')
      .eq('id', data.scheduleId)
      .maybeSingle();

    if (!sched) { await markRun(runId, 'failed', { error_code: 'validation', error_message: 'schedule not found' }); return; }
    if (sched.workspace_id !== data.workspaceId) { await markRun(runId, 'failed', { error_code: 'validation', error_message: 'workspace mismatch' }); return; }
    if (sched.state !== 'active') { await markRun(runId, 'skipped', { error_code: 'validation', error_message: 'schedule not active' }); return; }
    if (sched.paused) { await markRun(runId, 'skipped', { error_code: 'validation', error_message: 'schedule is paused' }); return; }

    const buildType: 'selected' | 'connecting' = sched.build_type === 'connecting' ? 'connecting' : 'selected';
    const index = await buildRelationIndex(supabaseAdmin, { workspaceId: data.workspaceId });
    const plan = resolveBuildSet({
      buildType,
      targets: asRefs(sched.targets),
      excluded: asRefs(sched.excluded),
      inputs: asRefs((sched.config as any)?.inputs),
      edges: index.edges.map(e => ({ sourceId: e.from, targetId: e.to })),
      nodes: index.nodes,
    });

    // Bad targets fail the whole run (error visible).
    if (plan.missingTargets.length) {
      await markRun(runId, 'failed', { build_type: buildType, error_code: 'target_not_in_lineage', error_message: `target(s) not in lineage: ${plan.missingTargets.join(', ')}`, error_columns: plan.missingTargets });
      return;
    }
    if (plan.nonBuildableTargets.length) {
      await markRun(runId, 'failed', { build_type: buildType, error_code: 'unbuildable_type', error_message: `target(s) cannot be built: ${plan.nonBuildableTargets.join(', ')}`, error_columns: plan.nonBuildableTargets });
      return;
    }
    // Project scope (G5): when scope='project', keep only build-set nodes whose
    // owning project is in config.projectScope.included (and not excluded). The
    // included list is the authoritative allow-list (the sidebar forces user
    // scope if it would be empty, so an empty list here means "don't filter"
    // rather than "drop everything").
    let ordered = plan.ordered;
    if ((sched as any).scope === 'project') {
      const ps = (sched.config as any)?.projectScope;
      const included = new Set<string>(Array.isArray(ps?.included) ? ps.included : []);
      const excluded = new Set<string>(Array.isArray(ps?.excluded) ? ps.excluded : []);
      if (included.size > 0) {
        const byNode = await resolveProjectsByArtifact(ordered.map(n => n.id), data.workspaceId);
        const before = ordered.length;
        ordered = ordered.filter(n => { const p = byNode.get(n.id); return !!p && included.has(p) && !excluded.has(p); });
        if (ordered.length !== before) {
          workerLogger.info({ runId, before, after: ordered.length }, '[ScheduleRun] project scope filtered the build set');
        }
      }
    }

    if (ordered.length === 0) {
      await markRun(runId, 'skipped', { build_type: buildType, error_message: 'empty build set' });
      return;
    }

    workerLogger.info({ runId, scheduleId: data.scheduleId, nodes: ordered.length }, '[ScheduleRun] dispatching build set');

    // Topological dispatch, gating each node on its in-plan parents succeeding.
    const status = new Map<string, 'succeeded' | 'failed' | 'skipped'>();
    const childJobs: any[] = [];
    const failedNodes: string[] = [];
    const ctx = { workspaceId: data.workspaceId, runId, scheduleId: data.scheduleId };

    for (const node of ordered) {
      const parentBad = node.parents.some(p => status.has(p) && status.get(p) !== 'succeeded');
      if (parentBad) {
        status.set(node.id, 'skipped');
        childJobs.push({ nodeId: node.id, type: node.type, status: 'skipped', errorCode: 'upstream_failed' });
        failedNodes.push(node.id);
        await updateChildJobs(runId, childJobs);
        continue;
      }

      const d = await dispatchNode(ctx, node);
      if (!d.ok) {
        status.set(node.id, 'failed');
        childJobs.push({ nodeId: node.id, type: node.type, status: 'failed', errorCode: d.errorCode, errorMessage: d.errorMessage });
        failedNodes.push(node.id);
        await updateChildJobs(runId, childJobs);
        continue;
      }

      if (d.noop) {
        // Transparent boundary (raw/synced source — nothing to rebuild in F1).
        // Counts as 'succeeded' so downstream gating + the run roll-up proceed.
        status.set(node.id, 'succeeded');
        childJobs.push({ nodeId: node.id, type: node.type, status: 'noop', reason: d.reason });
        await updateChildJobs(runId, childJobs);
        continue;
      }

      childJobs.push({ ...d.child, status: 'running' });
      await updateChildJobs(runId, childJobs);
      const outcome = await pollChildToTerminal(d.child);
      status.set(node.id, outcome.status);
      const idx = childJobs.findIndex(c => c.jobId === d.child.jobId);
      childJobs[idx] = { ...d.child, status: outcome.status, ...(outcome.errorCode ? { errorCode: outcome.errorCode, errorMessage: outcome.errorMessage } : {}) };
      if (outcome.status !== 'succeeded') failedNodes.push(node.id);
      await updateChildJobs(runId, childJobs);
    }

    const allOk = ordered.every(n => status.get(n.id) === 'succeeded');
    await markRun(runId, allOk ? 'succeeded' : 'failed', {
      build_type: buildType,
      build_set: ordered.map(n => ({ id: n.id, type: n.type, isTarget: n.isTarget })),
      child_jobs: childJobs,
      ...(allOk ? {} : { error_code: 'upstream_failed', error_message: `${failedNodes.length} node(s) failed or were skipped`, error_columns: failedNodes }),
    });
    workerLogger.info({ runId, scheduleId: data.scheduleId, status: allOk ? 'succeeded' : 'failed' }, '[ScheduleRun] run finished');
  } catch (e: any) {
    workerLogger.error({ runId, error: e?.message }, '[ScheduleRun] run errored');
    await markRun(runId, 'failed', { error_code: 'infra', error_message: e?.message ?? 'run failed' });
  }
}

let scheduleRunWorker: Worker | null = null;

export function startScheduleRunWorker(): Worker {
  scheduleRunWorker = new Worker<ScheduleRunJobData>(
    QUEUE_NAMES.SCHEDULE_RUN,
    async (job) => processScheduleRun(job.data),
    {
      connection: createRedisConnection(),
      concurrency: Number(process.env.SCHEDULE_CONCURRENCY ?? 2),
    },
  );
  scheduleRunWorker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message }, '[ScheduleRun] Job failed');
  });

  // Self-heal time triggers on startup: register repeatables for any active
  // time schedules missing one (saved while the worker/Redis was down, or
  // before this wiring existed), and drop orphans. Fire-and-forget — a failure
  // here must not prevent the worker from coming up.
  reconcileScheduleRepeatables().catch(err =>
    workerLogger.error({ error: err?.message }, '[ScheduleRun] repeatable reconcile failed'));

  workerLogger.info('🗓️  [ScheduleRun] Worker started');
  return scheduleRunWorker;
}

export async function stopScheduleRunWorker(): Promise<void> {
  if (scheduleRunWorker) {
    await scheduleRunWorker.close();
    scheduleRunWorker = null;
  }
}
