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
