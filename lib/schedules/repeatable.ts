// lib/schedules/repeatable.ts
// ═══════════════════════════════════════════════════════════════════
// BullMQ repeatable-job lifecycle for TIME-triggered schedules. Registered on
// Save (POST/PATCH /api/schedules), removed when the trigger changes away from
// time. Each fire enqueues a SCHEDULE_RUN job carrying {scheduleId, workspaceId,
// triggeredBy:'time'} (no runId — the worker mints the run row). Job names are
// workspace-namespaced so tenants sharing a schedule id can't collide. Mirrors
// lib/workers/schedule/schedule-manager.ts (canvas workflows).
// ═══════════════════════════════════════════════════════════════════

import { getScheduleRunQueue } from '@/lib/queues/definitions';
import { timeConfigToCron, type ScheduleTimeConfig } from './cron';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';

function repeatableJobName(workspaceId: string, scheduleId: string): string {
  return `schedule-${workspaceId}-${scheduleId}`;
}

export async function deactivateScheduleRepeatable(scheduleId: string, workspaceId: string): Promise<void> {
  const queue = getScheduleRunQueue();
  const name = repeatableJobName(workspaceId, scheduleId);
  // Match by the workspace-namespaced name we always register with — NOT a
  // substring of the key (a scheduleId could be a substring of another's key).
  const jobs = await queue.getRepeatableJobs();
  for (const j of jobs) {
    if (j.name === name) {
      await queue.removeRepeatableByKey(j.key);
      workerLogger.info({ scheduleId, workspaceId, key: j.key }, '[ScheduleRepeat] removed');
    }
  }
}

export async function activateScheduleRepeatable(args: {
  scheduleId: string;
  workspaceId: string;
  time: ScheduleTimeConfig;
  anchor?: Date;
}): Promise<void> {
  const { pattern, tz } = timeConfigToCron(args.time, args.anchor);
  const queue = getScheduleRunQueue();
  const name = repeatableJobName(args.workspaceId, args.scheduleId);

  // Replace any prior repeatable for this schedule (config may have changed).
  await deactivateScheduleRepeatable(args.scheduleId, args.workspaceId);
  await queue.add(
    name,
    { scheduleId: args.scheduleId, workspaceId: args.workspaceId, triggeredBy: 'time' },
    { repeat: { pattern, tz }, jobId: name },
  );
  workerLogger.info({ scheduleId: args.scheduleId, workspaceId: args.workspaceId, pattern, tz }, '[ScheduleRepeat] activated');
}

/** Startup reconcile: bring the registered repeatables in line with the DB.
 *  Registers the BullMQ repeatable for every active, non-paused, time-triggered
 *  schedule, and drops `schedule-*` repeatables that no longer correspond to one.
 *
 *  Makes time triggers SELF-HEALING: a schedule saved while Redis or the worker
 *  was down (or before this wiring existed) is otherwise orphaned — its row says
 *  trigger='time' but nothing ever fires it. Called on worker startup, where
 *  supabaseAdmin (service-role) can see every workspace's schedules. */
export async function reconcileScheduleRepeatables(): Promise<{ registered: number; removed: number }> {
  const queue = getScheduleRunQueue();

  const { data: schedules, error } = await supabaseAdmin
    .from('schedules')
    .select('id, workspace_id, config, created_at')
    .eq('trigger_type', 'time')
    .eq('state', 'active')
    .eq('paused', false);
  if (error) {
    // Don't touch Redis on a read failure — an empty `desired` would wipe every
    // repeatable. Bail and leave the existing registrations intact.
    workerLogger.error({ error: error.message }, '[ScheduleRepeat] reconcile aborted — schedule read failed');
    return { registered: 0, removed: 0 };
  }

  const desired = new Map<string, { id: string; workspace_id: string; time: ScheduleTimeConfig; created_at?: string }>();
  for (const s of (schedules || [])) {
    const time = (s.config as any)?.time as ScheduleTimeConfig | undefined;
    if (!time) continue; // active time schedule with no time config → skip (nothing to schedule)
    desired.set(repeatableJobName(s.workspace_id, s.id), { id: s.id, workspace_id: s.workspace_id, time, created_at: s.created_at });
  }

  // Drop orphaned repeatables (registered but no longer desired).
  let removed = 0;
  for (const j of await queue.getRepeatableJobs()) {
    if (j.name.startsWith('schedule-') && !desired.has(j.name)) {
      await queue.removeRepeatableByKey(j.key);
      removed++;
    }
  }

  // (Re-)register the desired set; activate replaces any stale prior registration.
  let registered = 0;
  for (const s of desired.values()) {
    try {
      await activateScheduleRepeatable({ scheduleId: s.id, workspaceId: s.workspace_id, time: s.time, anchor: s.created_at ? new Date(s.created_at) : undefined });
      registered++;
    } catch (e: any) {
      workerLogger.error({ scheduleId: s.id, error: e?.message }, '[ScheduleRepeat] reconcile failed for schedule');
    }
  }

  workerLogger.info({ registered, removed }, '[ScheduleRepeat] reconcile complete');
  return { registered, removed };
}
