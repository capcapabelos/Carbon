/**
 * Gmail Webhook Worker
 * Processes Gmail webhook events from the queue with:
 * - HTML to Markdown cleaning for LLM optimization
 * - 🚀 Data Ingestion Trigger (Palantir Philosophy)
 * - Correct schema mapping (message_id, thread_id)
 * - Retry logic & Idempotency (Global & Per-message)
 * - Anti-Stale Filter (Evita procesar mensajes antiguos)
 * 
 * v2.0 - Migrated to DATA_INGESTION queue
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getDataIngestionQueue } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateGmailIdempotencyKey,
} from '@/lib/queues/idempotency';
import { google } from 'googleapis';
import supabaseAdmin from '@/lib/db/client';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { cleanContentForLLM } from '@/lib/workers/utils/content-cleaner';
import {
  recordWebhookProcessed,
  recordWebhookFailure,
  recordDuplicateWebhook,
  recordJobRetry,
  updateWorkerHealth,
  setWorkerConcurrency,
  jobsProcessedCounter,
  jobDurationHistogram,
  workerActiveJobsGauge,
  startMetricsServer,
} from '@/lib/monitoring/metrics';
import {
  captureWorkerError,
  addBreadcrumb,
} from '@/lib/monitoring/sentry';

/**
 * Gmail webhook event data structure
 */
interface GmailWebhookData {
  emailAddress: string;
  historyId: string;
  receivedAt: string;
  pubsubMessage?: {
    data: string;
    messageId: string;
    publishTime: string;
  };
}

/**
 * Extract email body from Gmail's complex payload structure
 */
function extractEmailBody(payload: any): string {
  if (!payload) return '';
  if (payload.body?.data) {
    return Buffer.from(payload.body.data, 'base64').toString('utf8');
  }
  if (payload.parts) {
    const textPart = payload.parts.find((part: any) => part.mimeType === 'text/plain');
    if (textPart && textPart.body?.data) {
      return Buffer.from(textPart.body.data, 'base64').toString('utf8');
    }
    const htmlPart = payload.parts.find((part: any) => part.mimeType === 'text/html');
    if (htmlPart && htmlPart.body?.data) {
      return Buffer.from(htmlPart.body.data, 'base64').toString('utf8');
    }
    for (const part of payload.parts) {
      const nestedBody = extractEmailBody(part);
      if (nestedBody) return nestedBody;
    }
  }
  return '';
}

/**
 * 🚀 TRIGGER DE INGESTA: Envía el contenido al Data Ingestion Worker
 * Filosofía Palantir: TODO pasa, el valor emerge de las conexiones
 */
async function triggerDataIngestion(
  internalUserId: string, 
  table: string, 
  id: string, 
  content: string,
  metadata?: Record<string, any>
) {
  await getDataIngestionQueue().add(
    'ingest', 
    {
      userId: internalUserId,
      sourceTable: table,
      sourceId: id,
      content: content,
      metadata: {
        ...metadata,
        ingestion_source: 'gmail_webhook',
        queued_at: new Date().toISOString(),
      }
    },
    { 
      jobId: `ingest:${table}:${id}`,
      removeOnComplete: true,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 }
    }
  );
  workerLogger.info({ internalUserId, sourceId: id }, '📥 Sent to Data Ingestion');
}

/**
 * Process a single Gmail message and enqueue for persistence + ingestion
 */
async function processSingleMessage(
  gmailClient: any,
  messageId: string,
  userId: string
): Promise<void> {
  try {
    const messageDetails = await gmailClient.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'full',
    });

    // Anti-Stale Filter: Ignoramos correos de más de 24 horas
    const messageTimestamp = parseInt(messageDetails.data.internalDate);
    const oneDayAgo = Date.now() - (24 * 60 * 60 * 1000);
    if (messageTimestamp < oneDayAgo) {
      workerLogger.info({ messageId }, '📜 Skipping message: Too old for real-time analysis');
      return;
    }

    const headers = messageDetails.data.payload?.headers || [];
    const getHeaderValue = (name: string) =>
      headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

    const subject = getHeaderValue('Subject');
    const from = getHeaderValue('From');
    const to = getHeaderValue('To');
    const cc = getHeaderValue('Cc');
    const importance = getHeaderValue('Importance');
    const rawEmailBody = extractEmailBody(messageDetails.data.payload);
    const threadId = messageDetails.data.threadId;

    // Markdown limpio
    const cleanBody = cleanContentForLLM(rawEmailBody);

    workerLogger.info({ messageId, subject: subject.substring(0, 50) }, 'Gmail message processing');

    // 1. PERSISTENCIA (sin clasificación previa - Palantir no filtra)
    await getPersistenceQueue().add('persist', {
      table: 'gmail_messages',
      record: {
        id: messageId,
        message_id: messageId,
        user_id: userId,
        thread_id: threadId,
        subject: subject,
        sender: from,
        body_content: cleanBody,
        metadata: { 
          to, 
          cc, 
          importance, 
          received_at: new Date(messageTimestamp).toISOString() 
        },
      },
      upsertKeys: ['id'],
    });

    await getPersistenceQueue().add('persist', {
      table: 'gmail_threads',
      record: {
        id: threadId,
        thread_id: threadId,
        user_id: userId,
        last_message_at: new Date().toISOString(),
      },
      upsertKeys: ['id'],
    });

    // 🚀 2. DATA INGESTION (Palantir): Todo pasa, entidades se extraen después
    await triggerDataIngestion(
      userId, 
      'gmail_messages', 
      messageId, 
      `Subject: ${subject}\nFrom: ${from}\nTo: ${to}\n\n${cleanBody}`,
      {
        thread_id: threadId,
        importance,
        has_attachments: messageDetails.data.payload?.parts?.some((p: any) => p.filename) || false,
      }
    );

  } catch (error: any) {
    if (error.code === 404 || (error.response && error.response.status === 404)) {
      workerLogger.warn({ messageId }, 'Gmail message not found (404)');
      return;
    }
    throw error;
  }
}

/**
 * Process Gmail webhook event
 */
async function processGmailWebhook(job: Job<GmailWebhookData>): Promise<void> {
  const endTimer = startTimer('gmail-webhook-processing', { jobId: job.id, emailAddress: job.data.emailAddress });
  const startTime = Date.now();

  try {
    workerActiveJobsGauge.inc({ integration: 'gmail' });
    addBreadcrumb(`Processing Gmail webhook`, 'webhook', 'info', { jobId: job.id, emailAddress: job.data.emailAddress });
    
    if (job.attemptsMade > 0) recordJobRetry(QUEUE_NAMES.GMAIL_WEBHOOKS, 'gmail_notification');

    const { emailAddress, historyId } = job.data;
    
    // Idempotencia de Webhook
    const idempotencyKey = generateGmailIdempotencyKey(emailAddress, historyId, undefined, job.data.receivedAt);
    const { isDuplicate: isWebhookDuplicate } = await checkAndMarkProcessed(idempotencyKey, 86400, { jobId: job.id });

    if (isWebhookDuplicate) {
      recordDuplicateWebhook('gmail', 'gmail_notification');
      return;
    }

    const { data: watchData, error: watchError } = await supabaseAdmin
      .from('gmail_watch_channels')
      .select('user_id, history_id')
      .eq('email_address', emailAddress)
      .single();

    if (watchError || !watchData) {
      workerLogger.error({ emailAddress }, 'User context not found');
      return;
    }

    const userId = watchData.user_id;
    const lastCheckedHistoryId = watchData.history_id;

    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'gmail');
    if (tokenError || !accessToken) throw new Error('Access token unavailable');

    const authClient = new google.auth.OAuth2();
    authClient.setCredentials({ access_token: accessToken });
    const gmail = google.gmail({ version: 'v1', auth: authClient });

    const historyResponse = await gmail.users.history.list({
      userId: 'me',
      startHistoryId: lastCheckedHistoryId,
      historyTypes: ['messageAdded'],
    });

    const history = historyResponse.data.history || [];
    let processedMessages = 0;

    for (const record of history) {
      const addedMessages = record.messagesAdded || [];
      for (const { message } of addedMessages) {
        if (message?.id) {
          const messageKey = `proc_msg:gmail:${message.id}`;
          const { isDuplicate: isMessageDuplicate } = await checkAndMarkProcessed(messageKey, 3600);

          if (!isMessageDuplicate) {
            await processSingleMessage(gmail, message.id, userId);
            processedMessages++;
          } else {
            workerLogger.info({ messageId: message.id }, '⏭️ Skipping already processing message');
          }
        }
      }
      await job.updateProgress(Math.round(((history.indexOf(record) + 1) / history.length) * 100));
    }

    // Actualizamos el historial
    const latestHistoryId = historyResponse.data.historyId || historyId;
    await getPersistenceQueue().add('persist', {
      table: 'gmail_watch_channels',
      record: { user_id: userId, history_id: latestHistoryId, last_updated: new Date().toISOString() },
      upsertKeys: ['user_id'],
    });

    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('gmail', 'gmail_notification', 'success', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'gmail', status: 'success' });
    jobDurationHistogram.observe({ integration: 'gmail' }, durationSeconds);
    
  } catch (error) {
    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('gmail', 'gmail_notification', 'failed', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'gmail', status: 'failed' });
    throw error;
  } finally {
    workerActiveJobsGauge.dec({ integration: 'gmail' });
    endTimer();
  }
}

/**
 * Worker Setup
 */
export function startGmailWebhookWorker() {
  const worker = new Worker(QUEUE_NAMES.GMAIL_WEBHOOKS, processGmailWebhook, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.GMAIL_WORKER_CONCURRENCY || '8', 10),
    limiter: { max: 100, duration: 1000 },
  });

  worker.on('error', (error) => {
    updateWorkerHealth('gmail-webhook-worker', QUEUE_NAMES.GMAIL_WEBHOOKS, false);
    captureWorkerError(error, { workerName: 'gmail-webhook-worker', queueName: QUEUE_NAMES.GMAIL_WEBHOOKS });
  });

  updateWorkerHealth('gmail-webhook-worker', QUEUE_NAMES.GMAIL_WEBHOOKS, true);
  setWorkerConcurrency('gmail-webhook-worker', parseInt(process.env.GMAIL_WORKER_CONCURRENCY || '8', 10));
  startMetricsServer({ port: 9102, logger: workerLogger, integrationName: 'gmail' });

  return worker;
}

export default startGmailWebhookWorker;