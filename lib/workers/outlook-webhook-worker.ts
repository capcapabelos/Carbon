// lib/workers/outlook-webhook-worker.ts
/**
 * Outlook Webhook Worker
 * Processes Outlook/Microsoft Graph webhook events from the queue.
 * Refactored to ensure ALL events are sent to the persistence queue.
 * Integrated with Opportunity Evaluator for AI-driven workflows (Engranaje).
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getOpportunityQueue } from '@/lib/queues/definitions'; 
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateOutlookIdempotencyKey,
} from '@/lib/queues/idempotency';
import { supabase } from '@/lib/token-db';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { classifyEmailValue } from '@/lib/outlook/classifyEmailValue';
import { cleanHtmlForLLM } from '@/lib/utils/llm-cleaner';
import {
  recordWebhookProcessed,
  recordWebhookFailure,
  recordDuplicateWebhook,
  recordJobRetry,
  recordJobWaitingTime,
  updateWorkerHealth,
  setWorkerConcurrency,
  jobsProcessedCounter,
  jobDurationHistogram,
  workerActiveJobsGauge,
  startMetricsServer,
  stopMetricsServer,
} from '@/lib/monitoring/metrics';
import {
  captureWebhookError,
  captureWorkerError,
  addBreadcrumb,
} from '@/lib/monitoring/sentry';

interface OutlookWebhookData {
  changeType: string;
  clientState: string;
  resource: string;
  resourceData: {
    '@odata.type': string;
    '@odata.id': string;
    '@odata.etag': string;
    id: string;
  };
  subscriptionId: string;
  subscriptionExpirationDateTime: string;
  tenantId?: string;
  receivedAt: string;
}

const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';

/**
 * Fetch email details from Microsoft Graph
 */
async function fetchEmailDetails(messageId: string, accessToken: string): Promise<any> {
  const response = await fetch(`${GRAPH_API_BASE_URL}/me/messages/${messageId}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch email: ${response.status} ${response.statusText}`);
  }

  return response.json();
}

/**
 * 🚀 TRIGGER DE INTELIGENCIA: Envía el Markdown al Evaluador
 * Usamos el internalUserId para vincular este evento al ecosistema del usuario.
 */
async function triggerAIAnalysis(internalUserId: string, table: string, id: string, content: string) {
  await getOpportunityQueue().add('evaluate', {
    userId: internalUserId,
    sourceTable: table,
    sourceId: id,
    content: content,
  });
  workerLogger.info({ internalUserId, sourceId: id }, 'Sent to Opportunity Evaluator');
}

/**
 * Process Outlook email notification
 */
async function processEmailNotification(
  notification: OutlookWebhookData,
  userId: string,
  accessToken: string
): Promise<void> {
  const { resourceData, changeType } = notification;
  const messageId = resourceData.id;

  try {
    // 1. Manejo de Deletion
    if (changeType === 'deleted') {
      workerLogger.info({ userId, messageId }, 'Email deleted, enqueuing deletion job');
      await getPersistenceQueue().add('delete', {
        table: 'outlook_processed_emails',
        record: { user_id: userId, message_id: messageId }
      });
      return;
    }

    // 2. Fetch email details
    const emailData = await fetchEmailDetails(messageId, accessToken);
    const subject = emailData.subject || '';
    const from = emailData.from?.emailAddress?.address || '';
    const bodyPreview = emailData.bodyPreview || '';
    const rawBody = emailData.body?.content || bodyPreview;

    // 3. Limpieza de HTML a Markdown
    const cleanBody = cleanHtmlForLLM(rawBody);

    // 4. Clasificación de Valor
    let { classification, keywords } = await classifyEmailValue(subject, from, cleanBody);
    if (classification === 'BANAL') {
      // Corrección de tipo: Realizamos un cast a any para permitir la reasignación a 'GENERAL'
      // ya que este valor se convertirá a String para la persistencia.
      (classification as any) = 'GENERAL';
    }

    workerLogger.info({ userId, messageId, classification }, 'Email processed and ready for persistence');

    // 5. ENCOLAR EN PERSISTENCIA
    await getPersistenceQueue().add('persist', {
      table: 'outlook_processed_emails',
      record: {
        user_id: userId,
        message_id: messageId,
        subject,
        from_email: from,
        body_content: cleanBody,
        classification: String(classification), 
        keywords: keywords ? String(keywords) : 'None',
        processed_at: new Date().toISOString(),
      },
      upsertKeys: ['user_id', 'message_id'],
    });

    // 🚀 6. DISPARO EL ENGRANAJE (MAGIA IA)
    // Solo enviamos señales que no sean categorizadas como RUIDO absoluto en el futuro, 
    // pero por ahora enviamos todo el contenido limpio para análisis.
    await triggerAIAnalysis(userId, 'outlook_processed_emails', messageId, `Subject: ${subject}\n\n${cleanBody}`);

  } catch (error: any) {
    if (error.message?.includes('404') || error.message?.includes('NotFound')) {
      workerLogger.warn({ userId, messageId }, 'Outlook email not found (404)');
      return;
    }
    throw error;
  }
}

/**
 * Process calendar event notification
 */
async function processCalendarNotification(
  notification: OutlookWebhookData,
  userId: string,
  accessToken: string
): Promise<void> {
  const { resourceData, changeType } = notification;
  const eventId = resourceData.id;

  try {
    workerLogger.info({ userId, eventId, changeType }, 'Processing Calendar event persistence');

    if (changeType === 'deleted') {
      await getPersistenceQueue().add('delete', {
        table: 'outlook_calendar_events',
        record: { user_id: userId, event_id: eventId }
      });
      return;
    }

    await getPersistenceQueue().add('persist', {
      table: 'outlook_calendar_events',
      record: {
        user_id: userId,
        event_id: eventId,
        event_data: notification.resourceData,
        updated_at: new Date().toISOString(),
      },
      upsertKeys: ['user_id', 'event_id'],
    });

  } catch (error) {
    workerLogger.error({ userId, eventId, error: String(error) }, 'Error processing calendar event');
    throw error;
  }
}

/**
 * Main Process Logic
 */
async function processOutlookWebhook(job: Job<OutlookWebhookData>): Promise<void> {
  const endTimer = startTimer('outlook-webhook-processing', { jobId: job.id });
  const startTime = Date.now();

  try {
    workerActiveJobsGauge.inc({ integration: 'outlook' });
    
    const idempotencyKey = generateOutlookIdempotencyKey(
      job.data.clientState,
      job.data.resourceData.id,
      job.data.changeType,
      job.data.receivedAt
    );

    const { isDuplicate } = await checkAndMarkProcessed(idempotencyKey, 86400);

    if (isDuplicate) {
      recordDuplicateWebhook('outlook', job.data.changeType);
      return;
    }

    // 🔍 RESOLUCIÓN DE CONTEXTO: Obtenemos el internal user id
    const { data: subDataArray } = await supabase
      .from('outlook_subscriptions')
      .select('user_id')
      .eq('client_state', job.data.clientState);

    const internalUserId = subDataArray?.[0]?.user_id;

    if (!internalUserId) {
      workerLogger.error({ clientState: job.data.clientState }, 'Subscription user not found');
      return;
    }

    const { accessToken, error: tokenError } = await getAccessTokenForService(internalUserId, 'outlook');
    if (tokenError || !accessToken) throw new Error('Access token unavailable');

    const resource = job.data.resource.toLowerCase();
    
    if (resource.includes('/messages')) {
      await processEmailNotification(job.data, internalUserId, accessToken);
    } else if (resource.includes('/events')) {
      await processCalendarNotification(job.data, internalUserId, accessToken);
    } else {
      workerLogger.warn({ resource: job.data.resource }, 'Unknown Outlook resource type');
    }

    await job.updateProgress(100);
    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('outlook', job.data.changeType, 'success', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'outlook', status: 'success' });

  } catch (error) {
    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('outlook', job.data.changeType, 'failed', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'outlook', status: 'failed' });
    throw error;
  } finally {
    workerActiveJobsGauge.dec({ integration: 'outlook' });
    endTimer();
  }
}

/**
 * Worker Setup
 */
export function startOutlookWebhookWorker(): Worker {
  const worker = new Worker(
    QUEUE_NAMES.OUTLOOK_WEBHOOKS,
    processOutlookWebhook,
    {
      connection: getRedisConnection(),
      concurrency: parseInt(process.env.OUTLOOK_WORKER_CONCURRENCY || '8', 10),
      limiter: { max: 100, duration: 1000 },
    }
  );

  worker.on('error', (error) => {
    captureWorkerError(error, { workerName: 'outlook-webhook-worker', queueName: QUEUE_NAMES.OUTLOOK_WEBHOOKS });
  });

  updateWorkerHealth('outlook-webhook-worker', QUEUE_NAMES.OUTLOOK_WEBHOOKS, true);
  return worker;
}

export default startOutlookWebhookWorker;