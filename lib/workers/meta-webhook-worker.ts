// lib/workers/meta-webhook-worker.ts
/**
 * Meta (Facebook/Instagram) Webhook Worker
 * Processes Meta webhook events from the queue with:
 * - Retry logic
 * - Error handling
 * - Idempotency
 * - Comprehensive logging
 * - Monitoring & Observability
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateMetaIdempotencyKey,
} from '@/lib/queues/idempotency';
import { createClient } from '@supabase/supabase-js';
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
 * Meta webhook event data structure
 */
interface MetaWebhookData {
  object: string; // 'page', 'instagram', etc.
  entry: Array<{
    id: string; // Page/Account ID
    time: number; // Timestamp
    changes?: Array<{
      field: string; // 'feed', 'conversations', etc.
      value: any;
    }>;
    messaging?: Array<any>; // Messenger events
  }>;
  receivedAt: string;
  headers?: Record<string, string>;
}

/**
 * Process Meta webhook event
 */
async function processMetaWebhook(job: Job<MetaWebhookData>): Promise<void> {
  const endTimer = startTimer('meta-webhook-processing', {
    jobId: job.id,
    object: job.data.object,
  });
  const startTime = Date.now();

  try {
    // Increment active jobs gauge
    workerActiveJobsGauge.inc({ integration: 'meta' });
    
    // Add Sentry breadcrumb
    addBreadcrumb(
      `Processing Meta webhook: ${job.data.object}`,
      'webhook',
      'info',
      {
        jobId: job.id,
        object: job.data.object,
        attempt: job.attemptsMade,
      }
    );
    
    workerLogger.info(
      {
        jobId: job.id,
        object: job.data.object,
        entryCount: job.data.entry?.length || 0,
        attempt: job.attemptsMade,
      },
      'Processing Meta webhook'
    );

    // Record retry if applicable
    if (job.attemptsMade > 0) {
      recordJobRetry(QUEUE_NAMES.META_WEBHOOKS, job.data.object);
    }

    // Calculate waiting time
    const waitingTime = (Date.now() - job.timestamp) / 1000;
    recordJobWaitingTime(QUEUE_NAMES.META_WEBHOOKS, waitingTime);

    // 0. Validate event data exists
    if (!job.data.entry || job.data.entry.length === 0) {
      workerLogger.warn(
        {
          jobId: job.id,
          object: job.data.object,
        },
        'Meta webhook entry data is missing, skipping'
      );
      return;
    }

    // Process each entry in the webhook
    for (const entry of job.data.entry) {
      await processMetaEntry(entry, job.data.object, job.id || 'unknown');
    }

    // Update job progress
    await job.updateProgress(100);

    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record successful processing
    recordWebhookProcessed('meta', job.data.object, 'success', durationSeconds);
    
    // Record worker-level metrics
    jobsProcessedCounter.inc({ integration: 'meta', status: 'success' });
    jobDurationHistogram.observe({ integration: 'meta' }, durationSeconds);
    
    workerLogger.info(
      {
        jobId: job.id,
        object: job.data.object,
        duration,
      },
      'Meta webhook processed successfully'
    );
  } catch (error) {
    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record failed processing
    recordWebhookProcessed('meta', job.data.object, 'failed', durationSeconds);
    recordWebhookFailure(
      'meta',
      job.data.object,
      error instanceof Error ? error.name : 'UnknownError'
    );
    
    // Record worker-level failure metrics
    jobsProcessedCounter.inc({ integration: 'meta', status: 'failed' });
    jobDurationHistogram.observe({ integration: 'meta' }, durationSeconds);
    
    // Capture error in Sentry
    if (error instanceof Error) {
      captureWebhookError(error, {
        source: 'meta',
        topic: job.data.object,
        jobId: job.id,
        attempt: job.attemptsMade,
        entryCount: job.data.entry?.length || 0,
      });
    }

    workerLogger.error(
      {
        jobId: job.id,
        object: job.data.object,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        duration,
        attempt: job.attemptsMade,
      },
      'Error processing Meta webhook'
    );

    // Re-throw to trigger retry
    throw error;
  } finally {
    // Decrement active jobs gauge
    workerActiveJobsGauge.dec({ integration: 'meta' });
  }
}

/**
 * Process a single Meta entry
 */
async function processMetaEntry(
  entry: any,
  objectType: string,
  jobId: string
): Promise<void> {
  const pageId = entry.id;
  const timestamp = entry.time;

  workerLogger.debug(
    { jobId, pageId, objectType, timestamp },
    'Processing Meta entry'
  );

  // 1. Idempotency check
  const eventType = entry.changes
    ? entry.changes[0]?.field || 'unknown'
    : entry.messaging
    ? 'messaging'
    : 'unknown';
  
  const eventId = `${pageId}-${timestamp}-${eventType}`;
  
  const idempotencyKey = generateMetaIdempotencyKey(
    pageId,
    eventType,
    eventId,
    String(timestamp)
  );

  const { isDuplicate, marked } = await checkAndMarkProcessed(
    idempotencyKey,
    86400, // 24 hours
    {
      jobId,
      pageId,
      eventType,
    }
  );

  if (isDuplicate) {
    workerLogger.info(
      { jobId, idempotencyKey, pageId, eventType },
      'Duplicate Meta webhook detected, skipping'
    );
    return;
  }

  // 2. Route to appropriate handler based on event type
  if (entry.changes) {
    await handleMetaChanges(entry.changes, pageId, objectType);
  } else if (entry.messaging) {
    await handleMetaMessaging(entry.messaging, pageId);
  } else {
    workerLogger.warn(
      { jobId, pageId, entry },
      'Unknown Meta entry structure'
    );
  }
}

/**
 * Handle Meta changes (feed, reactions, comments, etc.)
 */
async function handleMetaChanges(
  changes: Array<any>,
  pageId: string,
  objectType: string
): Promise<void> {
  for (const change of changes) {
    const field = change.field;
    const value = change.value;

    workerLogger.info(
      { pageId, objectType, field, valuePreview: JSON.stringify(value).substring(0, 100) },
      `Processing Meta change: ${field}`
    );

    switch (field) {
      case 'feed':
        await handleFeedEvent(value, pageId);
        break;

      case 'reactions':
        await handleReactionEvent(value, pageId);
        break;

      case 'comments':
        await handleCommentEvent(value, pageId);
        break;

      case 'ratings':
        await handleRatingEvent(value, pageId);
        break;

      case 'conversations':
        await handleConversationEvent(value, pageId);
        break;

      case 'mention':
        await handleMentionEvent(value, pageId);
        break;

      case 'live_videos':
        await handleLiveVideoEvent(value, pageId);
        break;

      default:
        workerLogger.warn({ field, pageId }, 'Unhandled Meta change field');
    }
  }
}

/**
 * Handle Meta Messenger events
 */
async function handleMetaMessaging(
  messaging: Array<any>,
  pageId: string
): Promise<void> {
  for (const event of messaging) {
    const senderId = event.sender?.id;
    const recipientId = event.recipient?.id;
    const timestamp = event.timestamp;

    workerLogger.info(
      { pageId, senderId, recipientId, timestamp },
      'Processing Meta messaging event'
    );

    if (event.message) {
      await handleMessageEvent(event.message, senderId, pageId, timestamp);
    } else if (event.postback) {
      await handlePostbackEvent(event.postback, senderId, pageId);
    } else if (event.read) {
      await handleReadEvent(event.read, senderId, pageId);
    } else if (event.delivery) {
      await handleDeliveryEvent(event.delivery, senderId, pageId);
    } else {
      workerLogger.warn(
        { pageId, senderId, event },
        'Unknown Meta messaging event type'
      );
    }
  }
}

/**
 * Handler: Feed Event (Post updates)
 */
async function handleFeedEvent(value: any, pageId: string): Promise<void> {
  const postId = value.post_id;
  const verb = value.verb; // 'add', 'edit', 'remove'
  const item = value.item; // 'status', 'photo', 'video', etc.

  workerLogger.info(
    { pageId, postId, verb, item },
    'Processing feed event'
  );

  // TODO: Implement your business logic
  // Example: Store feed updates, trigger AI analysis, send notifications
  
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // Store feed event in database
  try {
    await supabase.from('meta_feed_events').insert({
      page_id: pageId,
      post_id: postId,
      verb,
      item,
      data: value,
      created_at: new Date().toISOString(),
    });

    workerLogger.info({ pageId, postId, verb }, 'Feed event stored');
  } catch (error) {
    workerLogger.error(
      { error, pageId, postId },
      'Error storing feed event'
    );
  }
}

/**
 * Handler: Reaction Event
 */
async function handleReactionEvent(value: any, pageId: string): Promise<void> {
  const reactionType = value.reaction_type; // 'like', 'love', 'wow', etc.
  const parentId = value.parent_id;
  const verb = value.verb; // 'add', 'remove'

  workerLogger.info(
    { pageId, reactionType, parentId, verb },
    'Processing reaction event'
  );

  // TODO: Implement reaction tracking
  // Example: Track sentiment, engagement metrics
}

/**
 * Handler: Comment Event
 */
async function handleCommentEvent(value: any, pageId: string): Promise<void> {
  const commentId = value.comment_id;
  const postId = value.post_id;
  const message = value.message;
  const verb = value.verb; // 'add', 'edit', 'remove'
  const from = value.from;

  workerLogger.info(
    { pageId, commentId, postId, verb, from: from?.id },
    'Processing comment event'
  );

  // TODO: Implement comment handling
  // Example: Auto-reply, sentiment analysis, moderation
  
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  try {
    await supabase.from('meta_comment_events').insert({
      page_id: pageId,
      comment_id: commentId,
      post_id: postId,
      verb,
      message,
      from_id: from?.id,
      from_name: from?.name,
      data: value,
      created_at: new Date().toISOString(),
    });

    workerLogger.info({ pageId, commentId, verb }, 'Comment event stored');
  } catch (error) {
    workerLogger.error(
      { error, pageId, commentId },
      'Error storing comment event'
    );
  }
}

/**
 * Handler: Rating Event
 */
async function handleRatingEvent(value: any, pageId: string): Promise<void> {
  const reviewText = value.review_text;
  const rating = value.rating;
  const verb = value.verb; // 'add', 'edit', 'remove'

  workerLogger.info(
    { pageId, rating, verb },
    'Processing rating event'
  );

  // TODO: Implement rating/review handling
  // Example: Alert on low ratings, thank users for positive reviews
}

/**
 * Handler: Conversation Event
 */
async function handleConversationEvent(value: any, pageId: string): Promise<void> {
  const threadId = value.thread_id;
  const verb = value.verb; // 'add', 'remove'

  workerLogger.info(
    { pageId, threadId, verb },
    'Processing conversation event'
  );

  // TODO: Implement conversation tracking
}

/**
 * Handler: Mention Event
 */
async function handleMentionEvent(value: any, pageId: string): Promise<void> {
  const postId = value.post_id;
  const verb = value.verb; // 'add'

  workerLogger.info(
    { pageId, postId, verb },
    'Processing mention event'
  );

  // TODO: Implement mention handling
  // Example: Auto-reply to mentions, notify team
}

/**
 * Handler: Live Video Event
 */
async function handleLiveVideoEvent(value: any, pageId: string): Promise<void> {
  const status = value.status; // 'live', 'stopped'
  const videoId = value.video_id;

  workerLogger.info(
    { pageId, videoId, status },
    'Processing live video event'
  );

  // TODO: Implement live video handling
}

/**
 * Handler: Message Event (Messenger)
 */
async function handleMessageEvent(
  message: any,
  senderId: string,
  pageId: string,
  timestamp: number
): Promise<void> {
  const mid = message.mid;
  const text = message.text;
  const attachments = message.attachments;

  workerLogger.info(
    { pageId, senderId, mid, hasText: !!text, hasAttachments: !!attachments },
    'Processing message event'
  );

  // Ignore messages from the page itself to prevent loops
  if (senderId === pageId) {
    workerLogger.debug({ pageId, senderId }, 'Ignoring message from page');
    return;
  }

  // TODO: Implement message handling
  // Example: Chatbot responses, customer support routing
  
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  try {
    await supabase.from('meta_messages').insert({
      page_id: pageId,
      sender_id: senderId,
      message_id: mid,
      text,
      attachments: attachments || [],
      timestamp: new Date(timestamp).toISOString(),
      created_at: new Date().toISOString(),
    });

    workerLogger.info({ pageId, mid }, 'Message stored');
  } catch (error) {
    workerLogger.error(
      { error, pageId, mid },
      'Error storing message'
    );
  }
}

/**
 * Handler: Postback Event (Button clicks)
 */
async function handlePostbackEvent(
  postback: any,
  senderId: string,
  pageId: string
): Promise<void> {
  const payload = postback.payload;
  const title = postback.title;

  workerLogger.info(
    { pageId, senderId, payload, title },
    'Processing postback event'
  );

  // TODO: Implement postback handling
  // Example: Handle button clicks, trigger workflows
}

/**
 * Handler: Read Event (Message read receipts)
 */
async function handleReadEvent(
  read: any,
  senderId: string,
  pageId: string
): Promise<void> {
  const watermark = read.watermark;

  workerLogger.debug(
    { pageId, senderId, watermark },
    'Processing read event'
  );

  // TODO: Implement read receipt tracking
}

/**
 * Handler: Delivery Event (Message delivery confirmation)
 */
async function handleDeliveryEvent(
  delivery: any,
  senderId: string,
  pageId: string
): Promise<void> {
  const mids = delivery.mids;
  const watermark = delivery.watermark;

  workerLogger.debug(
    { pageId, senderId, mids, watermark },
    'Processing delivery event'
  );

  // TODO: Implement delivery tracking
}

/**
 * Worker configuration
 */
const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: 8, // Process up to 8 jobs in parallel
  limiter: {
    max: 100, // Max 100 jobs
    duration: 60000, // per minute
  },
};

/**
 * Create and export Meta webhook worker
 */
export const createMetaWebhookWorker = (): Worker => {
  const worker = new Worker(
    QUEUE_NAMES.META_WEBHOOKS,
    processMetaWebhook,
    workerOptions
  );

  // Event handlers for monitoring
  worker.on('completed', (job) => {
    workerLogger.info(
      {
        jobId: job.id,
        object: job.data?.object,
        returnValue: job.returnvalue,
      },
      'Meta webhook job completed'
    );
  });

  worker.on('failed', (job, error) => {
    workerLogger.error(
      {
        jobId: job?.id,
        object: job?.data?.object,
        error: error.message,
        stack: error.stack,
        attemptsMade: job?.attemptsMade,
      },
      'Meta webhook job failed'
    );
  });

  worker.on('error', (error) => {
    workerLogger.error(
      { error: error.message },
      'Meta webhook worker error'
    );
    
    // Update health status on error
    updateWorkerHealth('meta-webhook-worker', QUEUE_NAMES.META_WEBHOOKS, false);
    
    // Capture in Sentry
    captureWorkerError(error, {
      workerName: 'meta-webhook-worker',
      queueName: QUEUE_NAMES.META_WEBHOOKS,
    });
  });

  worker.on('stalled', (jobId) => {
    workerLogger.warn({ jobId }, 'Meta webhook job stalled');
  });

  workerLogger.info('Meta webhook worker started');

  // Update health status
  updateWorkerHealth('meta-webhook-worker', QUEUE_NAMES.META_WEBHOOKS, true);
  setWorkerConcurrency('meta-webhook-worker', workerOptions.concurrency || 1);

  // Start metrics server
  const metricsPort = parseInt(process.env.METRICS_PORT || '9104', 10);
  startMetricsServer({
    port: metricsPort,
    logger: workerLogger,
    integrationName: 'meta',
  });

  return worker;
};

/**
 * Graceful shutdown
 */
export const shutdownMetaWebhookWorker = async (
  worker: Worker
): Promise<void> => {
  workerLogger.info('Shutting down Meta webhook worker...');
  
  // Update health status
  updateWorkerHealth('meta-webhook-worker', QUEUE_NAMES.META_WEBHOOKS, false);
  
  // Stop metrics server
  try {
    await stopMetricsServer('meta');
  } catch (error) {
    workerLogger.warn({ error }, 'Error stopping metrics server');
  }
  
  await worker.close();
  
  workerLogger.info('Meta webhook worker shut down');
};

/**
 * Start Meta webhook worker (for standalone execution)
 */
export const startMetaWebhookWorker = (): Worker => {
  workerLogger.info('Starting Meta webhook worker...');
  return createMetaWebhookWorker();
};
