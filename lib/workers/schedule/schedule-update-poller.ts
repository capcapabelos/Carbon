// lib/workers/schedule/schedule-update-poller.ts
// ═══════════════════════════════════════════════════════════════════
// UPDATE-trigger poller for the schedule engine (Fase 1). A 1-minute cron loop
// that fires `trigger_type='update'` schedules when their trigger resources have
// new committed data. It does NOT execute builds — it just enqueues SCHEDULE_RUN
// jobs (triggeredBy:'update'); the schedule-run-worker resolves + dispatches.
//
// No watermark table: each schedule's anchor is its last run's started_at (or
// its creation time if it never ran). A schedule fires when a trigger dataset
// has a dataset_transaction committed strictly after that anchor — and the run's
// started_at then advances the anchor, so the same data never re-fires. Bursts
// are deduped by a per-minute jobId; a concurrent run is skipped by an overlap
// guard (mirrors the time/manual paths).
//
// Source of "update" events = dataset_transactions (covers dataset/unstructured
// triggers directly, and sync triggers via the dataset the sync produces).
// object_type triggers emit on a separate ontology stream (Fase 2) and media_set
// triggers have no ledger here — both are out of scope for this poller.
//
// Distributed Redis lock so multiple worker replicas don't double-fire.
// Mirrors lib/workers/polling/polling-scheduler.ts.
// ═══════════════════════════════════════════════════════════════════

import * as cron from 'node-cron';
import { getScheduleRunQueue } from '@/lib/queues/definitions';
import { getSchedulerConnection } from '@/lib/queues/redis';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';

const LOCK_KEY = 'schedule:update:lock';
const LOCK_TTL_MS = 50_000; // < the 1-min tick, so a crashed holder frees it before the next tick

async function acquireLock(): Promise<boolean> {
  try {
    const redis = getSchedulerConnection();
    const r = await redis.set(LOCK_KEY, Date.now().toString(), 'PX', LOCK_TTL_MS, 'NX');
    return r === 'OK';
  } catch { return false; }
}
async function releaseLock(): Promise<void> {
  try { await getSchedulerConnection().del(LOCK_KEY); } catch { /* best-effort */ }
}

interface TriggerRef { id: string; type: string }

/** Resolve a schedule's trigger refs → the dataset_ids whose commits fire it.
 *  dataset/unstructured_dataset triggers ARE dataset ids; a sync trigger fires
 *  when the dataset it produces commits. object_type (Fase 2) and media_set are
 *  out of scope for this poller. */
async function triggerDatasetIds(workspaceId: string, triggers: TriggerRef[]): Promise<string[]> {
  const ids = new Set<string>();
  const syncIds: string[] = [];
  for (const t of triggers) {
    if (t.type === 'dataset' || t.type === 'unstructured_dataset') ids.add(t.id);
    else if (t.type === 'sync') syncIds.push(t.id);
  }
  if (syncIds.length) {
    const { data } = await supabaseAdmin
      .from('datasets').select('id, sync_file_id').in('sync_file_id', syncIds).eq('workspace_id', workspaceId);
    for (const d of (data || [])) ids.add(d.id);
  }
  return [...ids];
}

/** True if `datasetId` has a transaction committed strictly after `anchorIso`. */
async function hasNewTransaction(datasetId: string, anchorIso: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id')
    .eq('dataset_id', datasetId)
    .gt('committed_at', anchorIso)
    .limit(1);
  return !!(data && data.length > 0);
}

export async function runUpdatePollCycle(): Promise<{ checked: number; fired: number }> {
  const stats = { checked: 0, fired: 0 };
  if (!(await acquireLock())) {
    workerLogger.debug({}, '[ScheduleUpdate] another replica holds the lock — skip');
    return stats;
  }

  try {
    const { data: schedules, error } = await supabaseAdmin
      .from('schedules')
      .select('id, workspace_id, created_at, triggers, config')
      .eq('trigger_type', 'update')
      .eq('state', 'active')
      .eq('paused', false);
    if (error) { workerLogger.error({ error: error.message }, '[ScheduleUpdate] schedule read failed'); return stats; }

    for (const s of (schedules || [])) {
      stats.checked++;
      const triggers: TriggerRef[] = Array.isArray(s.triggers) ? s.triggers : [];
      if (triggers.length === 0) continue;
      const waitForAll = (s.config as any)?.waitForAll === true && triggers.length > 1;

      // Anchor = last run's start, or creation if it never ran.
      const { data: lastRun } = await supabaseAdmin
        .from('schedule_runs').select('started_at')
        .eq('schedule_id', s.id)
        .order('started_at', { ascending: false, nullsFirst: false })
        .limit(1).maybeSingle();
      const anchor: string = lastRun?.started_at || s.created_at;

      const datasetIds = await triggerDatasetIds(s.workspace_id, triggers);
      if (datasetIds.length === 0) continue; // only object_type/media_set triggers → not this poller

      const flags = await Promise.all(datasetIds.map(id => hasNewTransaction(id, anchor)));
      const shouldFire = waitForAll ? flags.every(Boolean) : flags.some(Boolean);
      if (!shouldFire) continue;

      // Overlap guard: never stack a second run while one is in flight.
      const { data: inflight } = await supabaseAdmin
        .from('schedule_runs').select('id').eq('schedule_id', s.id).in('status', ['queued', 'running']).limit(1);
      if (inflight && inflight.length > 0) continue;

      // Per-minute jobId dedups a burst; the worker mints the run row + re-guards.
      const bucket = Math.floor(Date.now() / 60_000);
      await getScheduleRunQueue().add(
        'run',
        { scheduleId: s.id, workspaceId: s.workspace_id, triggeredBy: 'update' },
        { jobId: `schedule-update-${s.id}-${bucket}` },
      );
      stats.fired++;
      workerLogger.info({ scheduleId: s.id, datasets: datasetIds.length, waitForAll }, '🔔 [ScheduleUpdate] fired on data update');
    }

    if (stats.fired > 0) workerLogger.info(stats, '[ScheduleUpdate] cycle complete');
  } finally {
    await releaseLock();
  }
  return stats;
}

let task: ReturnType<typeof cron.schedule> | null = null;

export function startScheduleUpdatePoller(cronExpression = '* * * * *'): void {
  if (task) { workerLogger.warn({}, '[ScheduleUpdate] poller already running'); return; }
  task = cron.schedule(
    cronExpression,
    () => { runUpdatePollCycle().catch(e => workerLogger.error({ error: e?.message }, '[ScheduleUpdate] cycle error')); },
    { timezone: 'UTC' },
  );
  workerLogger.info({ cronExpression }, '🔔 [ScheduleUpdate] Poller started (1-min tick)');
}

export function stopScheduleUpdatePoller(): void {
  if (task) { task.stop(); task = null; workerLogger.info({}, '[ScheduleUpdate] Poller stopped'); }
}
