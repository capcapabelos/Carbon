/**
 * Schedule Manager
 * Converts Schedule Trigger node parameters → BullMQ RepeatOptions
 * and manages the lifecycle of repeatable jobs.
 *
 * Uses the `canvas-workflow-execution` queue.
 *
 * v2.0 — workspace paradigm. Job payloads now carry `workspaceId` so
 * the worker can filter `canvas_workflows` by tenant under service-role.
 * BullMQ repeat keys are namespaced per-workspace to prevent collisions
 * across tenants that may share workflow ids.
 */

import { getCanvasWorkflowExecutionQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface ScheduleRepeatConfig {
  /** Cron pattern (5-field: min hour dom month dow) */
  pattern?: string;
  /** Interval in milliseconds (for seconds/minutes) */
  every?: number;
}

export interface CanvasExecutionJobData {
  workflowId: string;
  /** Audit / Redis SSE channel key (`rt:${userId}`) — kept per-user. */
  userId: string;
  /** Tenancy filter for service-role reads (canvas_workflows.workspace_id). */
  workspaceId: string;
  executionId: string;
  /** Optional inline trigger payload (used by polling/webhook enqueuers). */
  triggerData?: any;
  triggerSource?: string;
}

interface TriggerIntervalEntry {
  field: 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'cronExpression';
  secondsInterval?: number;
  minutesInterval?: number;
  hoursInterval?: number;
  daysInterval?: number;
  weeksInterval?: number;
  monthsInterval?: number;
  triggerAtMinute?: number;
  triggerAtHour?: number;
  triggerAtDay?: number[];
  triggerAtDayOfMonth?: number;
  expression?: string;
}

// ============================================================================
// CONVERSION: Trigger Params → BullMQ RepeatOptions
// ============================================================================

/**
 * Extracts the schedule interval config from a serialized trigger node.
 * The trigger params live at node.data.parameters.rule.interval[0]
 */
export function extractTriggerInterval(triggerNode: any): TriggerIntervalEntry | null {
  const params = triggerNode?.data?.parameters || triggerNode?.data?.params || {};
  const rule = params.rule;
  if (!rule?.interval || !Array.isArray(rule.interval) || rule.interval.length === 0) {
    return null;
  }
  return rule.interval[0] as TriggerIntervalEntry;
}

/**
 * Converts a trigger interval entry to BullMQ RepeatOptions.
 */
export function triggerParamsToBullMQRepeat(triggerNode: any): ScheduleRepeatConfig | null {
  const interval = extractTriggerInterval(triggerNode);
  if (!interval) return null;

  const min = interval.triggerAtMinute ?? 0;
  const hour = interval.triggerAtHour ?? 0;

  switch (interval.field) {
    case 'seconds': {
      const secs = interval.secondsInterval ?? 30;
      return { every: secs * 1000 };
    }
    case 'minutes': {
      const mins = interval.minutesInterval ?? 5;
      return { every: mins * 60_000 };
    }
    case 'hours': {
      const hrs = interval.hoursInterval ?? 1;
      return { pattern: `${min} */${hrs} * * *` };
    }
    case 'days': {
      const days = interval.daysInterval ?? 1;
      return { pattern: `${min} ${hour} */${days} * *` };
    }
    case 'weeks': {
      const weekdays = interval.triggerAtDay ?? [0];
      const dowList = weekdays.join(',');
      return { pattern: `${min} ${hour} * * ${dowList}` };
    }
    case 'months': {
      const dom = interval.triggerAtDayOfMonth ?? 1;
      const months = interval.monthsInterval ?? 1;
      return { pattern: `${min} ${hour} ${dom} */${months} *` };
    }
    case 'cronExpression': {
      const expr = interval.expression?.trim();
      if (!expr) return null;
      // BullMQ uses 5-field cron (min hour dom month dow).
      // If user provides 6-field (with seconds), strip the first field.
      const parts = expr.split(/\s+/);
      const pattern = parts.length >= 6 ? parts.slice(1).join(' ') : expr;
      return { pattern };
    }
    default:
      return null;
  }
}

// ============================================================================
// JOB LIFECYCLE
// ============================================================================

/**
 * Workspace-namespaced job name for a canvas workflow schedule.
 * Different workspaces sharing the same numeric workflow id cannot collide.
 */
function scheduleJobName(workspaceId: string, workflowId: string): string {
  return `schedule-${workspaceId}-${workflowId}`;
}

/**
 * Creates a BullMQ repeatable job for a canvas workflow.
 * Returns the job key for later removal.
 */
export async function activateSchedule(
  workflowId: string,
  userId: string,
  workspaceId: string,
  triggerNode: any,
): Promise<{ jobKey: string; repeatConfig: ScheduleRepeatConfig }> {
  const repeatConfig = triggerParamsToBullMQRepeat(triggerNode);
  if (!repeatConfig) {
    throw new Error('Cannot convert trigger parameters to schedule config');
  }

  const queue = getCanvasWorkflowExecutionQueue();
  const jobName = scheduleJobName(workspaceId, workflowId);

  const repeatOpts: any = {};
  if (repeatConfig.pattern) {
    repeatOpts.pattern = repeatConfig.pattern;
  } else if (repeatConfig.every) {
    repeatOpts.every = repeatConfig.every;
  }

  const job = await queue.add(
    jobName,
    {
      workflowId,
      userId,
      workspaceId,
      executionId: '', // filled at runtime by the worker
    } satisfies CanvasExecutionJobData,
    {
      repeat: repeatOpts,
      jobId: jobName,
    },
  );

  const jobKey = job.repeatJobKey || jobName;

  workerLogger.info(
    { workflowId, userId, workspaceId, repeatConfig, jobKey },
    '🟢 [SCHEDULE] Repeatable job created',
  );

  return { jobKey, repeatConfig };
}

/**
 * Removes the repeatable job for a canvas workflow.
 *
 * Accepts an optional `workspaceId` to scope the lookup to one workspace.
 * If omitted (legacy callers), falls back to matching by the workflowId
 * suffix — kept defensive so old jobs created before this refactor still
 * get cleaned up.
 */
export async function deactivateSchedule(
  workflowId: string,
  workspaceId?: string,
): Promise<void> {
  const queue = getCanvasWorkflowExecutionQueue();
  const targetName = workspaceId ? scheduleJobName(workspaceId, workflowId) : null;
  const legacyName = `schedule-${workflowId}`; // pre-v2 naming

  const repeatableJobs = await queue.getRepeatableJobs();
  const matching = repeatableJobs.filter((j) =>
    (targetName && j.name === targetName) ||
    j.name === legacyName ||
    j.key.includes(workflowId),
  );

  for (const job of matching) {
    await queue.removeRepeatableByKey(job.key);
    workerLogger.info(
      { workflowId, workspaceId, key: job.key },
      '🔴 [SCHEDULE] Repeatable job removed',
    );
  }

  if (matching.length === 0) {
    workerLogger.warn(
      { workflowId, workspaceId },
      '⚠️ [SCHEDULE] No repeatable job found to remove',
    );
  }
}

/**
 * Updates the schedule: removes old repeatable job and creates a new one.
 */
export async function updateSchedule(
  workflowId: string,
  userId: string,
  workspaceId: string,
  triggerNode: any,
): Promise<{ jobKey: string; repeatConfig: ScheduleRepeatConfig }> {
  await deactivateSchedule(workflowId, workspaceId);
  return activateSchedule(workflowId, userId, workspaceId, triggerNode);
}
