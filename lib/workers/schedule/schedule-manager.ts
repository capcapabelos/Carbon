/**
 * Schedule Manager
 * Converts Schedule Trigger node parameters → BullMQ RepeatOptions
 * and manages the lifecycle of repeatable jobs.
 *
 * Uses the `canvas-workflow-execution` queue.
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
  userId: string;
  executionId: string;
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
 * Creates a BullMQ repeatable job for a canvas workflow.
 * Returns the job key for later removal.
 */
export async function activateSchedule(
  workflowId: string,
  userId: string,
  triggerNode: any,
): Promise<{ jobKey: string; repeatConfig: ScheduleRepeatConfig }> {
  const repeatConfig = triggerParamsToBullMQRepeat(triggerNode);
  if (!repeatConfig) {
    throw new Error('Cannot convert trigger parameters to schedule config');
  }

  const queue = getCanvasWorkflowExecutionQueue();
  const jobName = `schedule-${workflowId}`;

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
      executionId: '', // filled at runtime by the worker
    } satisfies CanvasExecutionJobData,
    {
      repeat: repeatOpts,
      jobId: jobName,
    },
  );

  const jobKey = job.repeatJobKey || jobName;

  workerLogger.info(
    { workflowId, userId, repeatConfig, jobKey },
    '🟢 [SCHEDULE] Repeatable job created',
  );

  return { jobKey, repeatConfig };
}

/**
 * Removes the repeatable job for a canvas workflow.
 */
export async function deactivateSchedule(workflowId: string): Promise<void> {
  const queue = getCanvasWorkflowExecutionQueue();
  const jobName = `schedule-${workflowId}`;

  // Get all repeatable jobs and find ours
  const repeatableJobs = await queue.getRepeatableJobs();
  const matching = repeatableJobs.filter((j) => j.name === jobName || j.key.includes(workflowId));

  for (const job of matching) {
    await queue.removeRepeatableByKey(job.key);
    workerLogger.info({ workflowId, key: job.key }, '🔴 [SCHEDULE] Repeatable job removed');
  }

  if (matching.length === 0) {
    workerLogger.warn({ workflowId }, '⚠️ [SCHEDULE] No repeatable job found to remove');
  }
}

/**
 * Updates the schedule: removes old repeatable job and creates a new one.
 */
export async function updateSchedule(
  workflowId: string,
  userId: string,
  triggerNode: any,
): Promise<{ jobKey: string; repeatConfig: ScheduleRepeatConfig }> {
  await deactivateSchedule(workflowId);
  return activateSchedule(workflowId, userId, triggerNode);
}
