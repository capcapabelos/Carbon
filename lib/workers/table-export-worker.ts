// lib/workers/table-export-worker.ts
// BullMQ glue for the table-export execution engine. The processing logic
// lives in ./table-export/run-export.ts; this file only wires the queue, the
// worker, and the enqueue helper (mirrors the ml-training-worker split).

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getTableExportQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { runExport } from './table-export/run-export';

const LOG = '[TableExportWorker]';

export interface TableExportJobData {
  runId: string;
  exportId: string;
}

/** Enqueue a table-export run. jobId = runId makes it idempotent across
 *  rapid double-clicks (BullMQ no-ops a duplicate id). */
export async function enqueueTableExport(data: TableExportJobData): Promise<string> {
  const queue = getTableExportQueue();
  await queue.add('run', data, { jobId: data.runId });
  workerLogger.info({ runId: data.runId, exportId: data.exportId }, `${LOG} job enqueued`);
  return data.runId;
}

let worker: Worker | null = null;

export function startTableExportWorker(): Worker {
  worker = new Worker(
    QUEUE_NAMES.TABLE_EXPORT,
    async (job: Job<TableExportJobData>) => {
      await runExport(job.data.runId, job.data.exportId);
    },
    { connection: createRedisConnection(), concurrency: 2 },
  );
  worker.on('completed', (job) => workerLogger.info({ jobId: job.id }, `${LOG} job completed`));
  worker.on('failed', (job, err) => workerLogger.error({ jobId: job?.id, error: err?.message }, `${LOG} job failed`));
  workerLogger.info(`${LOG} Worker started (concurrency: 2)`);
  return worker;
}

export async function stopTableExportWorker(w?: Worker): Promise<void> {
  const target = w || worker;
  if (target) {
    await target.close();
    worker = null;
  }
}
