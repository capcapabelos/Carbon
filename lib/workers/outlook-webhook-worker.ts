/**
 * Outlook Webhook Worker - Palantir Edition
 * 
 * v2.0 - Migrated to DATA_INGESTION queue
 * Philosophy: Everything passes through, value emerges from connections
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getDataIngestionQueue } from '@/lib/queues/definitions'; 
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateOutlookIdempotencyKey,
} from '@/lib/queues/idempotency';
import { supabase } from '@/lib/logger/token-db';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { cleanContentForLLM } from '@/lib/workers/utils/content-cleaner';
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
 * 🚀 TRIGGER DE INGESTA: Envía el contenido al Data Ingestion Worker
 */
async function triggerDataIngestion(
  internalUserId: string, 
  table: string, 
  id: string, 
  content: string,
  metadata?: Record<string, any>
) {
  await getDataIngestionQueue().add('ingest', {
    userId: internalUserId,
    sourceTable: table,
    sourceId: id,
    content: content,
    metadata: {
      ...metadata,
      ingestion_source: 'outlook_webhook',
      queued_at: new Date().toISOString(),
    }
  });
  workerLogger.info({ internalUserId, sourceId: id }, '📥 Sent to Data Ingestion');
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
    const toRecipients = emailData.toRecipients?.map((r: any) => r.emailAddress?.address).join(', ') || '';
    const bodyPreview = emailData.bodyPreview || '';
    const rawBody = emailData.body?.content || bodyPreview;

    // 3. Limpieza de HTML a Markdown
    const cleanBody = cleanContentForLLM(rawBody);

    workerLogger.info({ userId, messageId, subject: subject.substring(0, 50) }, 'Email processed');

    // 4. PERSISTENCIA (sin clasificación previa - Palantir no filtra)
    await getPersistenceQueue().add('persist', {
      table: 'outlook_processed_emails',
      record: {
        user_id: userId,
        message_id: messageId,
        subject,
        from_email: from,
        body_content: cleanBody,
        processed_at: new Date().toISOString(),
        metadata: {
          to: toRecipients,
          importance: emailData.importance,
          has_attachments: emailData.hasAttachments,
        }
      },
      upsertKeys: ['user_id', 'message_id'],
    });

    // 🚀 5. DATA INGESTION (Palantir): Todo pasa
    await triggerDataIngestion(
      userId, 
      'outlook_processed_emails', 
      messageId, 
      `Subject: ${subject}\nFrom: ${from}\nTo: ${toRecipients}\n\n${cleanBody}`,
      {
        importance: emailData.importance,
        has_attachments: emailData.hasAttachments,
        conversation_id: emailData.conversationId,
      }
    );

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
    workerLogger.info({ userId, eventId, changeType }, 'Processing Calendar event');

    if (changeType === 'deleted') {
      await getPersistenceQueue().add('delete', {
        table: 'outlook_calendar_events',
        record: { user_id: userId, event_id: eventId }
      });
      return;
    }

    // Fetch event details
    const response = await fetch(`${GRAPH_API_BASE_URL}/me/events/${eventId}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch event: ${response.status}`);
    }

    const eventData = await response.json();

    await getPersistenceQueue().add('persist', {
      table: 'outlook_calendar_events',
      record: {
        user_id: userId,
        event_id: eventId,
        subject: eventData.subject,
        start_time: eventData.start?.dateTime,
        end_time: eventData.end?.dateTime,
        location: eventData.location?.displayName,
        attendees: eventData.attendees?.map((a: any) => a.emailAddress?.address),
        event_data: eventData,
        updated_at: new Date().toISOString(),
      },
      upsertKeys: ['user_id', 'event_id'],
    });

    // 🚀 Calendar events son muy valiosos para el Knowledge Graph
    const attendeeList = eventData.attendees?.map((a: any) => a.emailAddress?.name || a.emailAddress?.address).join(', ') || 'No attendees';
    await triggerDataIngestion(
      userId,
      'outlook_calendar_events',
      eventId,
      `Calendar Event: ${eventData.subject}\nWhen: ${eventData.start?.dateTime} - ${eventData.end?.dateTime}\nLocation: ${eventData.location?.displayName || 'No location'}\nAttendees: ${attendeeList}`,
      {
        start_time: eventData.start?.dateTime,
        end_time: eventData.end?.dateTime,
        is_all_day: eventData.isAllDay,
        response_status: eventData.responseStatus?.response,
      }
    );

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

    // Resolución de contexto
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
