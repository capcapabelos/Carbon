// lib/workers/outlook-webhook-worker.ts
/**
 * Outlook Webhook Worker
 * Processes Outlook/Microsoft Graph webhook events from the queue with:
 * - Retry logic
 * - Error handling
 * - Idempotency
 * - Comprehensive logging
 * - Monitoring & Observability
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

/**
 * Outlook webhook event data structure
 */
interface OutlookWebhookData {
  changeType: string; // 'created', 'updated', 'deleted'
  clientState: string;
  resource: string; // e.g., '/me/messages', '/me/events'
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

/**
 * Microsoft Graph API base URL
 */
const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';

/**
 * Fetch email details from Microsoft Graph
 */
async function fetchEmailDetails(
  messageId: string,
  accessToken: string
): Promise<any> {
  const response = await fetch(
    `${GRAPH_API_BASE_URL}/me/messages/${messageId}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  );

  if (!response.ok) {
    throw new Error(
      `Failed to fetch email: ${response.status} ${response.statusText}`
    );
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
    // ✅ MODIFICACIÓN: Encolar el comando DELETE si el email fue eliminado
    if (changeType === 'deleted') {
      workerLogger.info(
        { userId, messageId },
        'Email deleted, enqueuing deletion job'
      );
      
      // Encolar trabajo de borrado (DELETE) en la cola de persistencia
      await getPersistenceQueue().add('delete', {
        table: 'outlook_processed_emails',
        // El record solo necesita las claves primarias para el WHERE del DELETE
        record: {
          user_id: userId,
          message_id: messageId,
        }
      });

      return;
    }


    // 1. Fetch email details
    const emailData = await fetchEmailDetails(messageId, accessToken);

    const subject = emailData.subject || '';
    const from = emailData.from?.emailAddress?.address || '';
    const bodyPreview = emailData.bodyPreview || '';
    const body = emailData.body?.content || bodyPreview;

    workerLogger.info(
      {
        userId,
        messageId,
        subject: subject.substring(0, 50),
        from,
      },
      'Outlook email fetched'
    );

    // 2. Classify email value
    const { classification, keywords } = await classifyEmailValue(
      subject,
      from,
      body
    );

    workerLogger.info(
      {
        userId,
        messageId,
        classification,
        keywords,
      },
      'Email classified'
    );

    // 3. Filter out low-value emails
    if (classification === 'BANAL' || classification === 'SPAM') {
      workerLogger.info(
        { userId, classification, subject },
        'Outlook email ignored (noise filter)'
      );
      return;
    }

    // 4. High-value orchestration
    workerLogger.info(
      {
        userId,
        classification,
        keywords,
        from,
        subject,
      },
      'Outlook high-value email detected'
    );

    // Store in database or trigger workflows
    if (classification.includes('FACTURACION')) {
      workerLogger.info({ userId }, 'Triggering finance workflow');
      // TODO: Trigger finance workflow
      // await triggerFinanceWorkflow(userId, emailData);
    } else if (classification.includes('VENTAS')) {
      workerLogger.info({ userId }, 'Creating CRM alert');
      // TODO: Create CRM alert
      // await createCRMAlert(userId, emailData);
    } else if (classification.includes('SOPORTE')) {
      workerLogger.info({ userId }, 'Creating support ticket');
      // TODO: Create support ticket
      // await createSupportTicket(userId, emailData);
    } else if (classification.includes('PROCESOS')) {
      workerLogger.info({ userId }, 'Triggering process automation');
      // TODO: Trigger process automation
      // await triggerProcessAutomation(userId, emailData);
    }

    // Store processed email metadata via persistence queue
    await getPersistenceQueue().add('persist', {
      table: 'outlook_processed_emails',
      record: {
        user_id: userId,
        message_id: messageId,
        subject,
        from,
        classification,
        keywords,
        processed_at: new Date().toISOString(),
      },
    });
  } catch (error: any) {
    // Handle 404 errors gracefully (message deleted/moved)
    if (error.message?.includes('404') || error.message?.includes('NotFound')) {
      workerLogger.warn(
        { userId, messageId },
        'Outlook email not found (404 - likely deleted)'
      );
      return;
    }

    throw error; // Re-throw for retry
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
    workerLogger.info(
      {
        userId,
        eventId,
        changeType,
      },
      'Calendar event notification received'
    );

    // TODO: Implement calendar event processing
    // For now, just log it
  } catch (error) {
    workerLogger.error(
      {
        userId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      },
      'Error processing calendar event'
    );
    throw error;
  }
}

/**
 * Process Outlook webhook event
 */
async function processOutlookWebhook(
  job: Job<OutlookWebhookData>
): Promise<void> {
  const endTimer = startTimer('outlook-webhook-processing', {
    jobId: job.id,
    resourceId: job.data.resourceData.id,
  });
  const startTime = Date.now();

  try {
    // Increment active jobs gauge
    workerActiveJobsGauge.inc({ integration: 'outlook' });
    
    // Add Sentry breadcrumb
    addBreadcrumb(
      `Processing Outlook webhook: ${job.data.changeType}`,
      'webhook',
      'info',
      {
        jobId: job.id,
        resourceId: job.data.resourceData.id,
        attempt: job.attemptsMade,
      }
    );
    
    workerLogger.info(
      {
        jobId: job.id,
        resourceId: job.data.resourceData.id,
        changeType: job.data.changeType,
        resource: job.data.resource,
        attempt: job.attemptsMade,
      },
      'Processing Outlook webhook'
    );

    // Record retry if applicable
    if (job.attemptsMade > 0) {
      recordJobRetry(QUEUE_NAMES.OUTLOOK_WEBHOOKS, job.data.changeType);
    }

    // Calculate waiting time
    const waitingTime = (Date.now() - job.timestamp) / 1000;
    recordJobWaitingTime(QUEUE_NAMES.OUTLOOK_WEBHOOKS, waitingTime);

    const { resourceData, clientState, changeType } = job.data;
    const resourceId = resourceData.id;

    if (!resourceId || !clientState) {
      workerLogger.warn(
        { jobId: job.id },
        'Notification ignored: Missing resource ID or client state'
      );
      return;
    }

    // 1. Idempotency check
    const idempotencyKey = generateOutlookIdempotencyKey(
      clientState,
      resourceId,
      changeType,
      job.data.receivedAt
    );

    const { isDuplicate, marked } = await checkAndMarkProcessed(
      idempotencyKey,
      86400, // 24 hours
      {
        jobId: job.id,
        resourceId,
        changeType,
        clientState,
      }
    );

    if (isDuplicate) {
      workerLogger.info(
        { jobId: job.id, idempotencyKey },
        'Duplicate Outlook webhook detected, skipping'
      );
      
      // Record duplicate metric
      recordDuplicateWebhook('outlook', changeType);
      
      const durationSeconds = (Date.now() - startTime) / 1000;
      recordWebhookProcessed('outlook', changeType, 'success', durationSeconds);
      jobsProcessedCounter.inc({ integration: 'outlook', status: 'success' });
      
      return;
    }

    // 2. Get user ID from subscription
    const { data: subDataArray, error: dbError } = await supabase
      .from('outlook_subscriptions')
      .select('user_id')
      .eq('client_state', clientState);

    const subData = subDataArray?.length ? subDataArray[0] : null;

    if (dbError || !subData || !subData.user_id) {
      workerLogger.error(
        {
          clientState,
          error: dbError?.message || 'Not found',
        },
        'Client state not found or DB error'
      );
      
      const durationSeconds = (Date.now() - startTime) / 1000;
      recordWebhookProcessed('outlook', changeType, 'failed', durationSeconds);
      jobsProcessedCounter.inc({ integration: 'outlook', status: 'failed' });
      
      // Don't retry if subscription is not found
      return;
    }

    const userId = subData.user_id;
    workerLogger.info({ userId, clientState }, 'ClientState verified');

    // 3. Get access token
    const { accessToken, error: tokenError } = await getAccessTokenForService(
      userId,
      'outlook'
    );

    if (tokenError || !accessToken) {
      workerLogger.error(
        { userId, error: tokenError },
        'Failed to get Outlook access token'
      );
      throw new Error('Access token unavailable'); // Retry
    }

    // 4. Route to appropriate handler based on resource type
    if (job.data.resource.includes('/messages')) {
      await processEmailNotification(job.data, userId, accessToken);
    } else if (job.data.resource.includes('/events')) {
      await processCalendarNotification(job.data, userId, accessToken);
    } else {
      workerLogger.warn(
        { resource: job.data.resource },
        'Unknown Outlook resource type'
      );
    }

    // 5. Update job progress
    await job.updateProgress(100);

    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record successful processing
    recordWebhookProcessed('outlook', changeType, 'success', durationSeconds);
    
    // Record worker-level metrics
    jobsProcessedCounter.inc({ integration: 'outlook', status: 'success' });
    jobDurationHistogram.observe({ integration: 'outlook' }, durationSeconds);
    
    workerLogger.info(
      {
        jobId: job.id,
        resourceId,
        userId,
        changeType,
        duration,
      },
      'Outlook webhook processed successfully'
    );
  } catch (error) {
    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record failed processing
    recordWebhookProcessed('outlook', job.data.changeType, 'failed', durationSeconds);
    recordWebhookFailure(
      'outlook',
      job.data.changeType,
      error instanceof Error ? error.name : 'UnknownError'
    );
    
    // Record worker-level failure metrics
    jobsProcessedCounter.inc({ integration: 'outlook', status: 'failed' });
    jobDurationHistogram.observe({ integration: 'outlook' }, durationSeconds);
    
    // Capture error in Sentry
    if (error instanceof Error) {
      captureWebhookError(error, {
        source: 'outlook',
        topic: job.data.changeType,
        jobId: job.id,
        attempt: job.attemptsMade,
        resourceId: job.data.resourceData.id,
        subscriptionId: job.data.subscriptionId,
      });
    }

    workerLogger.error(
      {
        jobId: job.id,
        resourceId: job.data.resourceData.id,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        duration,
        attempt: job.attemptsMade,
      },
      'Error processing Outlook webhook'
    );

    // Re-throw to trigger retry
    throw error;
  } finally {
    // Decrement active jobs gauge
    workerActiveJobsGauge.dec({ integration: 'outlook' });
  }
}

/**
 * Create and export Outlook webhook worker
 */
export function startOutlookWebhookWorker(): Worker {
  const worker = new Worker(
    QUEUE_NAMES.OUTLOOK_WEBHOOKS,
    processOutlookWebhook,
    {
      connection: getRedisConnection(),
      concurrency: parseInt(process.env.OUTLOOK_WORKER_CONCURRENCY || '8', 10),
      limiter: {
        max: 100,
        duration: 1000, // 100 jobs per second max
      },
    }
  );

  // Event handlers
  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, 'Outlook webhook job completed');
  });

  worker.on('failed', (job, err) => {
    if (job) {
      workerLogger.error(
        {
          jobId: job.id,
          error: err.message,
          attempt: job.attemptsMade,
          maxAttempts: job.opts.attempts,
        },
        'Outlook webhook job failed'
      );
    }
  });

  worker.on('error', (error) => {
    workerLogger.error(
      { error: error.message },
      'Outlook webhook worker error'
    );
    
    // Update health status on error
    updateWorkerHealth('outlook-webhook-worker', QUEUE_NAMES.OUTLOOK_WEBHOOKS, false);
    
    // Capture in Sentry
    captureWorkerError(error, {
      workerName: 'outlook-webhook-worker',
      queueName: QUEUE_NAMES.OUTLOOK_WEBHOOKS,
    });
  });

  worker.on('stalled', (jobId) => {
    workerLogger.warn({ jobId }, 'Outlook webhook job stalled');
  });

  // Health check logging
  setInterval(() => {
    workerLogger.info(
      {
        queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS,
        isRunning: worker.isRunning(),
        isPaused: worker.isPaused(),
      },
      'Outlook worker status'
    );
  }, 60000); // Every minute

  workerLogger.info(
    {
      queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS,
      concurrency: parseInt(process.env.OUTLOOK_WORKER_CONCURRENCY || '8', 10),
    },
    'Outlook webhook worker started'
  );

  // Update health status
  updateWorkerHealth('outlook-webhook-worker', QUEUE_NAMES.OUTLOOK_WEBHOOKS, true);
  setWorkerConcurrency('outlook-webhook-worker', parseInt(process.env.OUTLOOK_WORKER_CONCURRENCY || '8', 10));

  // Start metrics server
  const metricsPort = parseInt(process.env.METRICS_PORT || '9103', 10);
  startMetricsServer({
    port: metricsPort,
    logger: workerLogger,
    integrationName: 'outlook',
  });

  return worker;
}

/**
 * Graceful shutdown
 */
export async function shutdownOutlookWebhookWorker(worker: Worker): Promise<void> {
  workerLogger.info('Shutting down Outlook webhook worker...');
  
  // Update health status
  updateWorkerHealth('outlook-webhook-worker', QUEUE_NAMES.OUTLOOK_WEBHOOKS, false);
  
  // Stop metrics server
  try {
    await stopMetricsServer('outlook');
  } catch (error) {
    workerLogger.warn({ error }, 'Error stopping metrics server');
  }
  
  await worker.close();
  workerLogger.info('Outlook webhook worker shut down');
}

export default startOutlookWebhookWorker;