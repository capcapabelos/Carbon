// lib/triggers/polling-manager.ts
// ============================================================================
// Polling Manager — schedules and manages recurring poll jobs for triggers
// Uses BullMQ repeatable jobs, same pattern as schedule-manager
// ============================================================================

import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import type { ActivatedTriggerMeta } from './types';

// ============================================================================
// QUEUE
// ============================================================================

const QUEUE_NAME = 'trigger-polling';

let pollingQueue: Queue | null = null;

function getPollingQueue(): Queue {
  if (!pollingQueue) {
    pollingQueue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 50,
        removeOnFail: 20,
        attempts: 2,
        backoff: { type: 'exponential', delay: 10_000 },
      },
    });
  }
  return pollingQueue;
}

// ============================================================================
// ACTIVATE POLLING
// ============================================================================

export interface PollingJobData {
  workflowId: string;
  userId: string;
  triggerNodeId: string;
  serviceType: string;
  adapterName: string;
  nodeParams: Record<string, any>;
}

/**
 * Create a repeatable BullMQ job that polls an external service.
 * The worker (trigger-polling-worker) picks up these jobs and calls the adapter's poll().
 */
export async function activatePolling(
  workflowId: string,
  userId: string,
  triggerNode: any,
  serviceType: string,
  adapterName: string,
  intervalMs: number,
): Promise<{ jobKey: string; intervalMs: number }> {
  const queue = getPollingQueue();
  const nodeParams = triggerNode.data?.parameters || triggerNode.data?.params || {};

  const jobData: PollingJobData = {
    workflowId,
    userId,
    triggerNodeId: triggerNode.id,
    serviceType,
    adapterName,
    nodeParams,
  };

  const jobId = `poll_${workflowId}`;

  // Remove any existing repeatable for this workflow
  const existing = await queue.getRepeatableJobs();
  for (const job of existing) {
    if (job.id === jobId) {
      await queue.removeRepeatableByKey(job.key);
    }
  }

  // Create repeatable job
  await queue.add(jobId, jobData, {
    repeat: { every: intervalMs },
    jobId,
  });

  return { jobKey: jobId, intervalMs };
}

// ============================================================================
// DEACTIVATE POLLING
// ============================================================================

export async function deactivatePolling(workflowId: string): Promise<void> {
  const queue = getPollingQueue();
  const jobId = `poll_${workflowId}`;

  const repeatables = await queue.getRepeatableJobs();
  for (const job of repeatables) {
    if (job.id === jobId) {
      await queue.removeRepeatableByKey(job.key);
    }
  }
}
