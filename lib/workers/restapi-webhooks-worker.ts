// lib/workers/restapi-webhooks-worker.ts
// BullMQ worker for the REST API source's async/triggered webhook execution.
// The synchronous "Run" path lives in the /run route (immediate UI feedback);
// this worker drives fire-and-forget / triggered runs. Both share the same
// execution engine (./adapters/restapi-adapter) and the same execution row
// lifecycle in `restapi_webhook_executions`.

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getRestapiWebhooksQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { loadServiceCredentialsAdmin } from '@/lib/services/credentials';
import { executeWebhook } from './adapters/restapi-adapter';

const LOG = '[RestApiWebhooksWorker]';

export interface RestapiWebhookJobData {
  executionId: string;   // restapi_webhook_executions.id (pre-created 'queued' row)
  webhookId: string;
  workspaceId: string;
  credentialId: string;
}

/** Enqueue an async webhook run. The execution row must already exist (status
 *  'queued'); its id is the jobId so a double-enqueue is a no-op. */
export async function enqueueWebhookRun(data: RestapiWebhookJobData): Promise<void> {
  const queue = getRestapiWebhooksQueue();
  await queue.add('run', data, { jobId: data.executionId });
  workerLogger.info({ webhookId: data.webhookId, executionId: data.executionId }, `${LOG} run enqueued`);
}

async function processRun(job: Job<RestapiWebhookJobData>): Promise<void> {
  const { executionId, webhookId, workspaceId, credentialId } = job.data;

  await supabaseAdmin
    .from('restapi_webhook_executions')
    .update({ status: 'running', started_at: new Date().toISOString() })
    .eq('id', executionId);

  const fail = async (message: string) => {
    await supabaseAdmin
      .from('restapi_webhook_executions')
      .update({ status: 'failed', error_message: message, finished_at: new Date().toISOString() })
      .eq('id', executionId);
  };

  const { data: webhook, error: whErr } = await supabaseAdmin
    .from('restapi_webhooks')
    .select('*')
    .eq('id', webhookId)
    .eq('workspace_id', workspaceId)
    .single();
  if (whErr || !webhook) {
    await fail('Webhook not found');
    throw new Error('Webhook not found');
  }

  const credRes = await loadServiceCredentialsAdmin(credentialId, 'restapi');
  if (!credRes.ok) {
    await fail(credRes.error);
    throw new Error(credRes.error);
  }

  try {
    const result = await executeWebhook(credRes.credentials, webhook);
    await supabaseAdmin
      .from('restapi_webhook_executions')
      .update({
        status: result.ok ? 'succeeded' : 'failed',
        response_status: result.status,
        response_body: result.body,
        duration_ms: result.durationMs,
        request_url: result.requestUrl,
        request_method: result.requestMethod,
        error_message: result.ok ? null : `HTTP ${result.status}`,
        finished_at: new Date().toISOString(),
      })
      .eq('id', executionId);
    await supabaseAdmin
      .from('restapi_webhooks')
      .update({ last_status: result.status, last_run_at: new Date().toISOString() })
      .eq('id', webhookId);
    workerLogger.info({ webhookId, executionId, status: result.status }, `${LOG} executed`);
  } catch (e: any) {
    await fail(e?.message || 'Execution failed');
    throw e;
  }
}

let worker: Worker | null = null;

export function startRestapiWebhooksWorker(): Worker {
  worker = new Worker(
    QUEUE_NAMES.RESTAPI_WEBHOOKS,
    processRun,
    { connection: createRedisConnection(), concurrency: 10 },
  );
  worker.on('completed', (job) => workerLogger.info({ jobId: job.id }, `${LOG} job completed`));
  worker.on('failed', (job, err) => workerLogger.error({ jobId: job?.id, error: err?.message }, `${LOG} job failed`));
  workerLogger.info(`${LOG} Worker started (concurrency: 10)`);
  return worker;
}

export async function stopRestapiWebhooksWorker(w?: Worker): Promise<void> {
  const target = w || worker;
  if (target) {
    await target.close();
    worker = null;
  }
}
