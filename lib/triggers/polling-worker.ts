// lib/triggers/polling-worker.ts
// ============================================================================
// Polling Worker — processes trigger-polling jobs
// When an adapter.poll() returns items, enqueues a workflow execution
// ============================================================================

import { Worker, type Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { getCanvasWorkflowExecutionQueue } from '@/lib/queues/definitions';
import supabaseAdmin from '@/lib/db/client';
import { getTriggerAdapter } from './registry';
import { getUserCredentials } from '@/lib/canvas/helper/credentials';
import type { PollingJobData } from './polling-manager';

const QUEUE_NAME = 'trigger-polling';

/**
 * Start the polling worker.
 * Call this once at server startup (e.g. in instrumentation.ts or a bootstrap script).
 */
export function startPollingWorker(): Worker {
  const worker = new Worker<PollingJobData>(
    QUEUE_NAME,
    async (job: Job<PollingJobData>) => {
      const { workflowId, userId, serviceType, adapterName, nodeParams } = job.data;

      console.log(`[polling-worker] Polling ${adapterName} for workflow ${workflowId}`);

      // Get adapter
      const adapter = getTriggerAdapter(adapterName);
      if (!adapter || !adapter.poll) {
        console.warn(`[polling-worker] No poll() for adapter: ${adapterName}`);
        return;
      }

      // Get credentials
      const credentials = await getUserCredentials(userId, serviceType);
      if (!credentials) {
        console.warn(`[polling-worker] No credentials for ${serviceType}, user ${userId}`);
        return;
      }

      // Load last poll state from workflow meta
      const { data: workflow } = await supabaseAdmin
        .from('canvas_workflows')
        .select('meta')
        .eq('id', workflowId)
        .single();

      const lastPollState = workflow?.meta?.poll_state || undefined;

      // Execute poll
      const result = await adapter.poll({
        credentials,
        nodeParams,
        lastPollState,
      });

      // Save poll state
      const currentMeta = workflow?.meta || {};
      await supabaseAdmin
        .from('canvas_workflows')
        .update({
          meta: {
            ...currentMeta,
            poll_state: result.pollState,
            last_polled_at: new Date().toISOString(),
          },
        })
        .eq('id', workflowId);

      // If new items found, trigger workflow execution
      if (result.items.length > 0) {
        console.log(`[polling-worker] ${result.items.length} new items from ${adapterName}, triggering workflow ${workflowId}`);

        const executionQueue = getCanvasWorkflowExecutionQueue();
        await executionQueue.add(
          `poll_exec_${workflowId}_${Date.now()}`,
          {
            workflowId,
            userId,
            executionId: `poll_${Date.now()}`,
            triggerData: result.items,
            triggerSource: adapterName,
          },
          { priority: 2 }
        );
      }
    },
    {
      connection: getRedisConnection(),
      concurrency: 5,
      limiter: { max: 10, duration: 60_000 }, // max 10 polls per minute
    }
  );

  worker.on('completed', (job) => {
    console.log(`[polling-worker] Completed: ${job.data.adapterName} for ${job.data.workflowId}`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[polling-worker] Failed: ${job?.data.adapterName}`, err.message);
  });

  return worker;
}
