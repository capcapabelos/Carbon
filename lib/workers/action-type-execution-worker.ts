/**
 * Action Type Execution Worker
 *
 * BullMQ consumer for the `ACTION_TYPE_EXECUTION` queue.  Picks up
 * Tier-3 jobs enqueued by the ActionType wrapper when the dataset is
 * too large to run synchronously, drives the streaming pipeline
 * (fetch → map → OT sync) with bounded memory, and writes progress
 * into the pre-existing `action_type_executions` row so the UI can
 * poll it from the History tab.
 *
 * Per-batch updates are throttled by `DEFAULT_PROGRESS_INTERVAL`
 * (streaming.ts default) so we don't hammer the DB with a UPDATE
 * per page — typically one persist every 2 pages.
 */

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { getExecutor } from '@/lib/executors/registry';
import { loadActionType } from '@/lib/executors/actiontype/loader';
import { runStreamingBatches } from '@/lib/executors/actiontype/streaming';
import { finalizeExecution } from '@/lib/executors/actiontype/persist';
import type {
  ActionTypeContext,
  ActionTypeExecutionReport,
} from '@/lib/executors/actiontype/types';
import type { ActionTypeJobData } from '@/lib/executors/actiontype/background';

const LOG_PREFIX = '[ACTION-TYPE-EXEC]';

// ============================================================================
// WORKER ENTRY POINT
// ============================================================================

async function processJob(job: Job<ActionTypeJobData>): Promise<void> {
  const data = job.data;
  const t0 = Date.now();

  workerLogger.info(
    { actionTypeId: data.actionTypeId, executionRowId: data.executionRowId, totalEstimated: data.totalEstimated },
    `${LOG_PREFIX} picked up`,
  );

  // ── Load action_type record + OT schema ──
  let loaded;
  try {
    loaded = await loadActionType(data.actionTypeId);
  } catch (err: any) {
    await finalizeExecution(data.executionRowId, {
      workspaceId: data.workspaceId,
      userId:      data.userId,
      loaded:      null,
      succeeded:   false,
      error:       err?.message || 'Failed to load action type',
      report:      makeEmptyReport(data, { totalMs: Date.now() - t0 }),
    });
    throw err;
  }

  // ── Resolve the underlying service executor ──
  const executor = getExecutor(loaded.config.service);
  if (!executor || !executor.streamBatches) {
    const error = !executor
      ? `No executor registered for service "${loaded.config.service}"`
      : `Service "${loaded.config.service}" does not support streaming`;
    await finalizeExecution(data.executionRowId, {
      workspaceId: data.workspaceId,
      userId:      data.userId,
      loaded,
      succeeded:   false,
      error,
      report:      makeEmptyReport(data, { totalMs: Date.now() - t0 }, loaded),
    });
    throw new Error(error);
  }

  // ── Run the streaming pipeline ──
  const ctx: ActionTypeContext = {
    actionTypeId: data.actionTypeId,
    workspaceId:  data.workspaceId,
    userId:       data.userId,
  };

  const tSvc = Date.now();
  const streamResult = await runStreamingBatches(
    executor,
    loaded,
    {
      resource:   loaded.config.resource,
      operation:  loaded.config.operation,
      parameters: data.parameters,
      credentials: data.credentials,
      userId:     data.userId,
    },
    ctx,
    { persistRowId: data.executionRowId },
  );
  const serviceMs = Date.now() - tSvc;
  const totalMs   = Date.now() - t0;

  // ── Build final report ──
  const report: ActionTypeExecutionReport = {
    actionTypeId:    data.actionTypeId,
    templateVersion: (loaded.config.templateVersion as number | null) ?? null,
    service:         loaded.config.service,
    resource:        loaded.config.resource,
    operation:       loaded.config.operation,
    direction:       loaded.direction,
    validation:      { ok: true, errors: [], warnings: [] },
    inputParams:     data.parameters,
    serviceRequest:  {
      resource:  loaded.config.resource,
      operation: loaded.config.operation,
      params:    data.parameters,
    },
    serviceResponse: {
      success: true,
      data: {
        streamed:        true,
        totalRows:       streamResult.totalRows,
        pagesProcessed:  streamResult.pagesProcessed,
        cancelled:       streamResult.cancelled,
      },
    },
    otSync:  streamResult.sync,
    timing:  { validationMs: 0, serviceMs, syncMs: 0, totalMs },
  };

  await finalizeExecution(data.executionRowId, {
    workspaceId: data.workspaceId,
    userId:      data.userId,
    loaded,
    succeeded:   streamResult.sync.errors.length === 0 && !streamResult.cancelled,
    error:       streamResult.cancelled ? 'Cancelled' : null,
    report,
  });

  workerLogger.info(
    {
      actionTypeId:   data.actionTypeId,
      executionRowId: data.executionRowId,
      upserted:       streamResult.sync.upserted,
      updated:        streamResult.sync.updated,
      errors:         streamResult.sync.errors.length,
      pages:          streamResult.pagesProcessed,
      totalMs,
    },
    `${LOG_PREFIX} finished`,
  );
}

// ============================================================================
// BOOTSTRAP
// ============================================================================

let worker: Worker<ActionTypeJobData> | null = null;

export function startActionTypeExecutionWorker(): Worker<ActionTypeJobData> {
  if (worker) return worker;

  worker = new Worker<ActionTypeJobData>(
    QUEUE_NAMES.ACTION_TYPE_EXECUTION,
    processJob,
    {
      connection: createRedisConnection(),
      concurrency: 2,
      lockDuration: 5 * 60 * 1000, // 5 min — large pulls can take a while
    },
  );

  worker.on('ready',     () => workerLogger.info(`${LOG_PREFIX} ready`));
  worker.on('error',     (e) => workerLogger.error({ error: e.message }, `${LOG_PREFIX} error`));
  worker.on('failed',    (job, err) => workerLogger.error(
    { jobId: job?.id, error: err.message },
    `${LOG_PREFIX} job failed`,
  ));
  worker.on('completed', (job) => workerLogger.debug(
    { jobId: job.id },
    `${LOG_PREFIX} job completed`,
  ));

  return worker;
}

export async function stopActionTypeExecutionWorker(): Promise<void> {
  if (!worker) return;
  await worker.close();
  worker = null;
}

// ============================================================================
// HELPERS
// ============================================================================

function makeEmptyReport(
  data: ActionTypeJobData,
  timing: { totalMs: number },
  loaded?: { config: { service: string; resource: string; operation: string; templateVersion?: number | null }; direction: 'read' | 'write' | 'readwrite' },
): ActionTypeExecutionReport {
  return {
    actionTypeId:    data.actionTypeId,
    templateVersion: loaded?.config.templateVersion ?? null,
    service:         loaded?.config.service  ?? '',
    resource:        loaded?.config.resource ?? '',
    operation:       loaded?.config.operation ?? '',
    direction:       loaded?.direction ?? 'read',
    validation:      { ok: false, errors: [], warnings: [] },
    inputParams:     data.parameters,
    serviceRequest:  { resource: '', operation: '', params: {} },
    serviceResponse: { success: false },
    otSync:          null,
    timing:          { validationMs: 0, serviceMs: 0, syncMs: 0, totalMs: timing.totalMs },
  };
}
