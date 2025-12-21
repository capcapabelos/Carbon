// lib/workers/gmail-webhook-worker.ts
/**
 * Gmail Webhook Worker
 * Processes Gmail webhook events from the queue with:
 * - Retry logic
 * - Error handling
 * - Idempotency
 * - Comprehensive logging
 * - Monitoring & Observability
 * - Persistence to Database (via Persistence Queue)
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateGmailIdempotencyKey,
} from '@/lib/queues/idempotency';
import { google } from 'googleapis';
import supabaseAdmin from '@/lib/db/client';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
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

  // Case 1: Direct body (simple message without parts)
  if (payload.body?.data) {
    return Buffer.from(payload.body.data, 'base64').toString('utf8');
  }

  // Case 2: Multi-part message (most common)
  if (payload.parts) {
    // Find text/plain part
    const textPart = payload.parts.find(
      (part: any) => part.mimeType === 'text/plain'
    );

    if (textPart && textPart.body?.data) {
      return Buffer.from(textPart.body.data, 'base64').toString('utf8');
    }

    // Recursive search in nested parts
    for (const part of payload.parts) {
      const nestedBody = extractEmailBody(part);
      if (nestedBody) return nestedBody;
    }
  }

  return '';
}

/**
 * Classify email value using AI/rules
 */
async function classifyEmailValue(
  subject: string,
  from: string,
  body: string,
  importance: string
): Promise<{ classification: string; keywords: string }> {
  const subjectLower = subject.toLowerCase();
  const fromLower = from.toLowerCase();

  // Noise filter: Known promotional senders
  const noiseDomains = [
    'idealista.com',
    'temuemail.com',
    'mail.mrfinan.com',
    'e.fiverr.com',
    'e.cnfans.com',
    'info@creditilia.es',
    'mail.kreditiweb.com',
    'hsnstore.com',
  ];

  if (noiseDomains.some((domain) => fromLower.includes(domain))) {
    return { classification: 'BANAL', keywords: 'known_promo_sender' };
  }

  // High value detection
  if (subjectLower.includes('factura') || body.toLowerCase().includes('invoice')) {
    return { classification: 'FACTURACION', keywords: 'invoice, payment' };
  }

  if (subjectLower.includes('propuesta') || importance === 'High') {
    return { classification: 'VENTAS_ALTO_VALOR', keywords: 'proposal, high importance' };
  }

  if (subjectLower.includes('newsletter') || subjectLower.includes('promoción')) {
    return { classification: 'BANAL', keywords: 'newsletter' };
  }

  return { classification: 'MISC', keywords: 'general' };
}

/**
 * Process a single Gmail message and enqueue for persistence
 */
async function processSingleMessage(
  gmailClient: any,
  messageId: string,
  userId: string
): Promise<void> {
  try {
    // 1. Get message details
    const messageDetails = await gmailClient.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'full',
    });

    // 2. Extract headers and body
    const headers = messageDetails.data.payload?.headers || [];
    const getHeaderValue = (name: string) =>
      headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())
        ?.value || '';

    const subject = getHeaderValue('Subject');
    const from = getHeaderValue('From');
    const importance = getHeaderValue('Importance');
    const emailBody = extractEmailBody(messageDetails.data.payload);
    const threadId = messageDetails.data.threadId;

    // 3. Classify email
    const { classification, keywords } = await classifyEmailValue(
      subject,
      from,
      emailBody,
      importance
    );

    if (classification === 'BANAL' || classification === 'SPAM') {
      workerLogger.info(
        { classification, subject, from, messageId },
        'Gmail message ignored (noise filter)'
      );
      return; // Skip low-value emails
    }

    // 4. High-value orchestration & PERSISTENCE
    workerLogger.info(
      { classification, keywords, from, subject, messageId },
      'Gmail high-value message detected'
    );

    // PERSISTENCE: Enqueue message data to the persistence worker
 await getPersistenceQueue().add('persist', {
  table: 'gmail_messages',
  record: {
    id: messageId,
    user_id: userId,
    thread_id: threadId, // <--- Esto ahora entrará porque la columna ya es TEXT
    subject: subject,
    sender: from,
    body_content: emailBody,
    classification: classification,
    metadata: {
      keywords,
      importance,
      received_at: new Date().toISOString(),
    },
  },
  upsertKeys: ['id'],
});

// PERSISTENCE: Update/Create thread record
await getPersistenceQueue().add('persist', {
  table: 'gmail_threads',
  record: {
    id: threadId,        // Primary Key
    thread_id: threadId, // <--- AÑADE ESTO para evitar el error 23502 (Not Null)
    user_id: userId,
    last_message_at: new Date().toISOString(),
  },
  upsertKeys: ['id'],
});

    // PERSISTENCE: Update/Create thread record
    await getPersistenceQueue().add('persist', {
      table: 'gmail_threads',
      record: {
        id: threadId,
        user_id: userId,
        last_message_at: new Date().toISOString(),
      },
      upsertKeys: ['id'],
    });

    if (classification.includes('FACTURACION')) {
      workerLogger.info({ userId, messageId }, 'Finance workflow data persisted');
    } else if (classification.includes('VENTAS')) {
      workerLogger.info({ userId, messageId }, 'CRM alert data persisted');
    }

  } catch (error: any) {
    // Handle 404 errors gracefully (message deleted/moved)
    if (
      error.code === 404 ||
      (error.response && error.response.status === 404)
    ) {
      workerLogger.warn(
        { messageId },
        'Gmail message not found (404 - likely deleted)'
      );
      return;
    }

    throw error; // Re-throw for retry
  }
}

/**
 * Process Gmail webhook event
 */
async function processGmailWebhook(job: Job<GmailWebhookData>): Promise<void> {
  const endTimer = startTimer('gmail-webhook-processing', {
    jobId: job.id,
    emailAddress: job.data.emailAddress,
  });
  const startTime = Date.now();

  try {
    // Increment active jobs gauge
    workerActiveJobsGauge.inc({ integration: 'gmail' });
    
    // Add Sentry breadcrumb
    addBreadcrumb(
      `Processing Gmail webhook: ${job.data.emailAddress}`,
      'webhook',
      'info',
      {
        jobId: job.id,
        emailAddress: job.data.emailAddress,
        attempt: job.attemptsMade,
      }
    );
    
    workerLogger.info(
      {
        jobId: job.id,
        emailAddress: job.data.emailAddress,
        historyId: job.data.historyId,
        attempt: job.attemptsMade,
      },
      'Processing Gmail webhook'
    );

    // Record retry if applicable
    if (job.attemptsMade > 0) {
      recordJobRetry(QUEUE_NAMES.GMAIL_WEBHOOKS, 'gmail_notification');
    }

    // Calculate waiting time
    const waitingTime = (Date.now() - job.timestamp) / 1000;
    recordJobWaitingTime(QUEUE_NAMES.GMAIL_WEBHOOKS, waitingTime);

    const { emailAddress, historyId } = job.data;

    // 1. Idempotency check
    const idempotencyKey = generateGmailIdempotencyKey(
      emailAddress,
      historyId,
      undefined,
      job.data.receivedAt
    );

    const { isDuplicate, marked } = await checkAndMarkProcessed(
      idempotencyKey,
      86400, // 24 hours
      {
        jobId: job.id,
        emailAddress,
        historyId,
      }
    );

    if (isDuplicate) {
      workerLogger.info(
        { jobId: job.id, idempotencyKey },
        'Duplicate Gmail webhook detected, skipping'
      );
      
      // Record duplicate metric
      recordDuplicateWebhook('gmail', 'gmail_notification');
      
      const durationSeconds = (Date.now() - startTime) / 1000;
      recordWebhookProcessed('gmail', 'gmail_notification', 'success', durationSeconds);
      jobsProcessedCounter.inc({ integration: 'gmail', status: 'success' });
      
      return;
    }

    // 2. Get user context from database
    const { data: watchData, error: watchError } = await supabaseAdmin
      .from('gmail_watch_channels')
      .select('user_id, history_id')
      .eq('email_address', emailAddress)
      .single();

    if (watchError || !watchData) {
      workerLogger.error(
        { emailAddress, error: watchError },
        'User context not found for Gmail email address'
      );
      
      const durationSeconds = (Date.now() - startTime) / 1000;
      recordWebhookProcessed('gmail', 'gmail_notification', 'failed', durationSeconds);
      jobsProcessedCounter.inc({ integration: 'gmail', status: 'failed' });
      
      // Don't retry if user context is missing
      return;
    }

    const userId = watchData.user_id;
    const lastCheckedHistoryId = watchData.history_id;

    // 3. Get access token
    const { accessToken, error: tokenError } = await getAccessTokenForService(
      userId,
      'gmail'
    );

    if (tokenError || !accessToken) {
      workerLogger.error(
        { userId, error: tokenError },
        'Failed to get Gmail access token'
      );
      throw new Error('Access token unavailable'); // Retry
    }

    // 4. Initialize Gmail API client
    const authClient = new google.auth.OAuth2();
    authClient.setCredentials({ access_token: accessToken });
    const gmail = google.gmail({ version: 'v1', auth: authClient });

    // 5. Get history changes
    const historyResponse = await gmail.users.history.list({
      userId: 'me',
      startHistoryId: lastCheckedHistoryId,
      historyTypes: ['messageAdded', 'labelAdded', 'labelRemoved'],
    });

    const history = historyResponse.data.history || [];

    workerLogger.info(
      { userId, historyRecords: history.length },
      'Gmail history retrieved'
    );

    // 6. Process each message added
    let processedMessages = 0;
    for (const record of history) {
      const addedMessages = record.messagesAdded || [];
      for (const { message } of addedMessages) {
        if (message?.id) {
          await processSingleMessage(gmail, message.id, userId);
          processedMessages++;
        }
      }

      // Progress update
      await job.updateProgress(
        Math.round(
          ((history.indexOf(record) + 1) / history.length) * 100
        )
      );
    }

    // 7. Update history ID in database via persistence queue
    const latestHistoryId = historyResponse.data.historyId || historyId;
    await getPersistenceQueue().add('persist', {
      table: 'gmail_watch_channels',
      record: {
        user_id: userId,
        history_id: latestHistoryId,
        last_updated: new Date().toISOString(),
      },
      upsertKeys: ['user_id'],
    });

    workerLogger.info(
      { userId, latestHistoryId },
      'Gmail history ID queued for update'
    );

    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record successful processing
    recordWebhookProcessed('gmail', 'gmail_notification', 'success', durationSeconds);
    
    // Record worker-level metrics
    jobsProcessedCounter.inc({ integration: 'gmail', status: 'success' });
    jobDurationHistogram.observe({ integration: 'gmail' }, durationSeconds);
    
    workerLogger.info(
      {
        jobId: job.id,
        emailAddress,
        userId,
        historyRecords: history.length,
        processedMessages,
        duration,
      },
      'Gmail webhook processed successfully'
    );
  } catch (error) {
    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record failed processing
    recordWebhookProcessed('gmail', 'gmail_notification', 'failed', durationSeconds);
    recordWebhookFailure(
      'gmail',
      'gmail_notification',
      error instanceof Error ? error.name : 'UnknownError'
    );
    
    // Record worker-level failure metrics
    jobsProcessedCounter.inc({ integration: 'gmail', status: 'failed' });
    jobDurationHistogram.observe({ integration: 'gmail' }, durationSeconds);
    
    // Capture error in Sentry
    if (error instanceof Error) {
      captureWebhookError(error, {
        source: 'gmail',
        topic: 'gmail_notification',
        jobId: job.id,
        attempt: job.attemptsMade,
        emailAddress: job.data.emailAddress,
        historyId: job.data.historyId,
      });
    }

    workerLogger.error(
      {
        jobId: job.id,
        emailAddress: job.data.emailAddress,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        duration,
        attempt: job.attemptsMade,
      },
      'Error processing Gmail webhook'
    );

    // Re-throw to trigger retry
    throw error;
  } finally {
    // Decrement active jobs gauge
    workerActiveJobsGauge.dec({ integration: 'gmail' });
  }
}

/**
 * Create and export Gmail webhook worker
 */
export function startGmailWebhookWorker(): Worker {
  const worker = new Worker(QUEUE_NAMES.GMAIL_WEBHOOKS, processGmailWebhook, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.GMAIL_WORKER_CONCURRENCY || '8', 10),
    limiter: {
      max: 100,
      duration: 1000, // 100 jobs per second max
    },
  });

  // Event handlers
  worker.on('completed', (job) => {
    workerLogger.info(
      { jobId: job.id },
      'Gmail webhook job completed'
    );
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
        'Gmail webhook job failed'
      );
    }
  });

  worker.on('error', (error) => {
    workerLogger.error(
      { error: error.message },
      'Gmail webhook worker error'
    );
    
    // Update health status on error
    updateWorkerHealth('gmail-webhook-worker', QUEUE_NAMES.GMAIL_WEBHOOKS, false);
    
    // Capture in Sentry
    captureWorkerError(error, {
      workerName: 'gmail-webhook-worker',
      queueName: QUEUE_NAMES.GMAIL_WEBHOOKS,
    });
  });

  worker.on('stalled', (jobId) => {
    workerLogger.warn({ jobId }, 'Gmail webhook job stalled');
  });

  // Health check logging
  setInterval(() => {
    workerLogger.info(
      {
        queue: QUEUE_NAMES.GMAIL_WEBHOOKS,
        isRunning: worker.isRunning(),
        isPaused: worker.isPaused(),
      },
      'Gmail worker status'
    );
  }, 60000); // Every minute

  workerLogger.info(
    {
      queue: QUEUE_NAMES.GMAIL_WEBHOOKS,
      concurrency: parseInt(process.env.GMAIL_WORKER_CONCURRENCY || '8', 10),
    },
    'Gmail webhook worker started'
  );

  // Update health status
  updateWorkerHealth('gmail-webhook-worker', QUEUE_NAMES.GMAIL_WEBHOOKS, true);
  setWorkerConcurrency('gmail-webhook-worker', parseInt(process.env.GMAIL_WORKER_CONCURRENCY || '8', 10));

  // Start metrics server
  const metricsPort = parseInt(process.env.METRICS_PORT || '9102', 10);
  startMetricsServer({
    port: metricsPort,
    logger: workerLogger,
    integrationName: 'gmail',
  });

  return worker;
}

/**
 * Graceful shutdown
 */
export async function shutdownGmailWebhookWorker(worker: Worker): Promise<void> {
  workerLogger.info('Shutting down Gmail webhook worker...');
  
  // Update health status
  updateWorkerHealth('gmail-webhook-worker', QUEUE_NAMES.GMAIL_WEBHOOKS, false);
  
  // Stop metrics server
  try {
    await stopMetricsServer('gmail');
  } catch (error) {
    workerLogger.warn({ error }, 'Error stopping metrics server');
  }
  
  await worker.close();
  workerLogger.info('Gmail webhook worker shut down');
}

export default startGmailWebhookWorker;