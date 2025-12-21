// lib/workers/outlook-webhook-worker.ts
/**
 * Outlook Webhook Worker
 * Processes Outlook/Microsoft Graph webhook events from the queue.
 * Refactored to ensure ALL events are sent to the persistence queue.
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateOutlookIdempotencyKey,
} from '@/lib/queues/idempotency';
import { supabase } from '@/lib/token-db';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { classifyEmailValue } from '@/lib/outlook/classifyEmailValue';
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
    const body = emailData.body?.content || bodyPreview;

    // 3. Classify email value
    const { classification, keywords } = await classifyEmailValue(subject, from, body);

    // =======================================================================
    // 🚀 SECCIÓN DE CLASIFICACIÓN (BANAL O IMPORTANTE)
    // En este punto el motor de IA/Reglas ha determinado la categoría del email.
    // Aunque sea BANAL, procedemos a la persistencia para mantener el historial
    // completo del usuario, pero permitimos disparar flujos específicos si es crítico.
    // =======================================================================
    workerLogger.info({ userId, messageId, classification }, 'Email processed and ready for persistence');

    // 4. Orchestration for high value (Triggers workflows but doesn't stop persistence)
    if (classification.includes('FACTURACION')) {
      workerLogger.info({ userId }, 'Triggering finance workflow');
      // await triggerFinanceWorkflow(userId, emailData);
    }

    // 5. ENCOLAR SIEMPRE EN PERSISTENCIA
    // MEJORA APLICADA: Forzamos String() para evitar errores "malformed array literal" (22P02)
    // si las columnas en DB son de tipo texto pero reciben objetos o formatos inesperados.
    await getPersistenceQueue().add('persist', {
      table: 'outlook_processed_emails',
      record: {
        user_id: userId,
        message_id: messageId,
        subject,
        from_email: from,
        classification: String(classification), 
        keywords: keywords ? String(keywords) : 'None',
        processed_at: new Date().toISOString(),
      },
      upsertKeys: ['user_id', 'message_id'],
    });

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

    // Si es borrado, encolamos el delete
    if (changeType === 'deleted') {
      await getPersistenceQueue().add('delete', {
        table: 'outlook_calendar_events',
        record: { user_id: userId, event_id: eventId }
      });
      return;
    }

    // Nota: Aquí se debería hacer un fetch del evento similar a fetchEmailDetails si se requieren detalles extra.
    // Por ahora, enviamos la notificación básica a la cola para asegurar que crezca.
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
    
    // Idempotency check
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

    // Get user from subscription
    const { data: subDataArray } = await supabase
      .from('outlook_subscriptions')
      .select('user_id')
      .eq('client_state', job.data.clientState);

    const userId = subDataArray?.[0]?.user_id;

    if (!userId) {
      workerLogger.error({ clientState: job.data.clientState }, 'Subscription user not found');
      return;
    }

    // Get access token
    const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
    if (tokenError || !accessToken) throw new Error('Access token unavailable');

    // Route to handlers (Ensuring they return promises and are awaited)
    const resource = job.data.resource.toLowerCase();
    
    if (resource.includes('/messages')) {
      await processEmailNotification(job.data, userId, accessToken);
    } else if (resource.includes('/events')) {
      await processCalendarNotification(job.data, userId, accessToken);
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