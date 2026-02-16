/**
 * Meta (Facebook/Instagram) Webhook Worker - Palantir Edition
 * 
 * v2.0 - Migrated to DATA_INGESTION queue
 * Philosophy: Everything passes through, value emerges from connections
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getDataIngestionQueue } from '@/lib/queues/definitions'; 
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateMetaIdempotencyKey,
} from '@/lib/queues/idempotency';
import { supabase } from '@/lib/logger/token-db';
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

interface MetaWebhookData {
  object: string; 
  entry: Array<{
    id: string;
    time: number; 
    changes?: Array<{
      field: string; 
      value: any;
    }>;
    messaging?: Array<any>; 
  }>;
  receivedAt: string;
  headers?: Record<string, string>;
}

/**
 * Genera un contexto Markdown para el LLM
 */
function generateMetaMarkdown(source: 'FEED' | 'COMMENT' | 'MESSENGER', content: string, pageId: string, extra?: Record<string, any>): string {
  const cleanContent = cleanContentForLLM(content);
  let markdown = `### Evento Meta (${source})
- **Page ID:** ${pageId}
- **Contenido:** ${cleanContent}
- **Fecha:** ${new Date().toLocaleString()}`;

  if (extra?.from_name) {
    markdown += `\n- **De:** ${extra.from_name}`;
  }
  if (extra?.post_id) {
    markdown += `\n- **Post ID:** ${extra.post_id}`;
  }
  
  return markdown;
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
      ingestion_source: 'meta_webhook',
      queued_at: new Date().toISOString(),
    }
  });
  workerLogger.info({ internalUserId, sourceId: id }, '📥 Sent to Data Ingestion');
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
    workerActiveJobsGauge.inc({ integration: 'meta' });
    
    addBreadcrumb(
      `Processing Meta webhook: ${job.data.object}`,
      'webhook',
      'info',
      { jobId: job.id, object: job.data.object, attempt: job.attemptsMade }
    );
    
    const { object, entry } = job.data;

    if (!entry || entry.length === 0) {
      workerLogger.warn({ jobId: job.id }, 'Meta webhook entry data is missing');
      return;
    }

    for (const item of entry) {
      // Resolución de dueño
      const { data: metaData } = await supabase
        .from('meta_connected_pages')
        .select('user_id')
        .eq('page_id', item.id)
        .single();

      const internalUserId = metaData?.user_id;

      if (!internalUserId) {
        workerLogger.error({ pageId: item.id }, 'Internal user context not found for Meta Page');
        continue;
      }

      await processMetaEntry(item, object, job.id || 'unknown', internalUserId);
    }

    await job.updateProgress(100);

    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('meta', object, 'success', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'meta', status: 'success' });
    
    workerLogger.info({ jobId: job.id, duration: endTimer() }, 'Meta webhook processed');
  } catch (error) {
    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('meta', job.data.object, 'failed', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'meta', status: 'failed' });
    throw error;
  } finally {
    workerActiveJobsGauge.dec({ integration: 'meta' });
  }
}

/**
 * Process a single Meta entry
 */
async function processMetaEntry(entry: any, objectType: string, jobId: string, internalUserId: string): Promise<void> {
  const pageId = entry.id;
  const timestamp = entry.time;

  const eventType = entry.changes ? entry.changes[0]?.field || 'unknown' : entry.messaging ? 'messaging' : 'unknown';
  const eventId = `${pageId}-${timestamp}-${eventType}`;
  const idempotencyKey = generateMetaIdempotencyKey(pageId, eventType, eventId, String(timestamp));

  const { isDuplicate } = await checkAndMarkProcessed(idempotencyKey, 86400);
  if (isDuplicate) return;

  if (entry.changes) {
    await handleMetaChanges(entry.changes, pageId, objectType, internalUserId);
  } else if (entry.messaging) {
    await handleMetaMessaging(entry.messaging, pageId, internalUserId);
  }
}

/**
 * Handle Meta changes
 */
async function handleMetaChanges(changes: Array<any>, pageId: string, objectType: string, internalUserId: string): Promise<void> {
  for (const change of changes) {
    const field = change.field;
    const value = change.value;

    if (field === 'feed') {
      if (value.item === 'comment') {
        await handleCommentEvent(value, pageId, internalUserId);
      } else if (value.item === 'post' || value.item === 'status') {
        await handleFeedEvent(value, pageId, internalUserId);
      } else {
        // Palantir: otros tipos de feed también pueden ser valiosos
        workerLogger.info({ item: value.item }, 'Processing other feed activity');
        await handleGenericFeedEvent(value, pageId, internalUserId, value.item);
      }
    } else {
      workerLogger.debug({ field }, 'Non-feed field - processing for data enrichment');
      // Incluso campos no-feed pueden tener valor
      await handleGenericFieldEvent(field, value, pageId, internalUserId);
    }
  }
}

/**
 * Handle Meta Messenger events
 */
async function handleMetaMessaging(messaging: Array<any>, pageId: string, internalUserId: string): Promise<void> {
  for (const event of messaging) {
    if (event.message) {
      await handleMessageEvent(event.message, event.sender?.id, pageId, event.timestamp, internalUserId);
    }
    // Palantir: otros eventos de messaging también son valiosos
    if (event.delivery) {
      await handleDeliveryEvent(event, pageId, internalUserId);
    }
    if (event.read) {
      await handleReadEvent(event, pageId, internalUserId);
    }
  }
}

/**
 * Handler: Feed Event
 */
async function handleFeedEvent(value: any, pageId: string, internalUserId: string): Promise<void> {
  const postId = value.post_id;
  const markdown = generateMetaMarkdown('FEED', value.message || '', pageId);

  await getPersistenceQueue().add('persist', {
    table: 'meta_feed_events',
    record: {
      page_id: pageId,
      user_id: internalUserId,
      post_id: postId,
      verb: value.verb,
      item: value.item,
      body_content: markdown,
      message_data: value,
      created_at: new Date().toISOString(),
    },
    upsertKeys: ['post_id'],
  });

  await triggerDataIngestion(
    internalUserId, 
    'meta_feed_events', 
    postId, 
    markdown,
    {
      verb: value.verb,
      item: value.item,
      page_id: pageId,
    }
  );
}

/**
 * Handler: Comment Event
 */
async function handleCommentEvent(value: any, pageId: string, internalUserId: string): Promise<void> {
  const commentId = value.comment_id;
  const markdown = generateMetaMarkdown('COMMENT', value.message || '', pageId, {
    from_name: value.from?.name,
    post_id: value.post_id,
  });

  await getPersistenceQueue().add('persist', {
    table: 'meta_comment_events',
    record: {
      page_id: pageId,
      user_id: internalUserId,
      comment_id: commentId,
      post_id: value.post_id,
      body_content: markdown,
      from_name: value.from?.name,
      message_data: value,
      created_at: new Date().toISOString(),
    },
    upsertKeys: ['comment_id'],
  });

  await triggerDataIngestion(
    internalUserId, 
    'meta_comment_events', 
    commentId, 
    markdown,
    {
      post_id: value.post_id,
      from_name: value.from?.name,
      from_id: value.from?.id,
      verb: value.verb,
    }
  );
}

/**
 * Handler: Message Event (Messenger)
 */
async function handleMessageEvent(message: any, senderId: string, pageId: string, timestamp: number, internalUserId: string): Promise<void> {
  if (senderId === pageId) return; // Ignorar mensajes propios

  const mid = message.mid;
  const markdown = generateMetaMarkdown('MESSENGER', message.text || '', pageId);

  await getPersistenceQueue().add('persist', {
    table: 'meta_messages',
    record: {
      page_id: pageId,
      user_id: internalUserId,
      sender_id: senderId,
      message_id: mid,
      body_content: markdown,
      message_data: message,
      created_at: new Date(timestamp).toISOString(),
    },
    upsertKeys: ['message_id'],
  });

  await triggerDataIngestion(
    internalUserId, 
    'meta_messages', 
    mid, 
    markdown,
    {
      sender_id: senderId,
      has_attachments: message.attachments?.length > 0,
      is_echo: message.is_echo || false,
    }
  );
}

/**
 * Handler: Generic Feed Event (for Palantir completeness)
 */
async function handleGenericFeedEvent(value: any, pageId: string, internalUserId: string, itemType: string): Promise<void> {
  const eventId = value.post_id || value.comment_id || `${pageId}-${Date.now()}`;
  const markdown = `### Meta Feed Event (${itemType})
- **Page ID:** ${pageId}
- **Type:** ${itemType}
- **Verb:** ${value.verb || 'unknown'}
- **Fecha:** ${new Date().toLocaleString()}`;

  await triggerDataIngestion(
    internalUserId,
    'meta_feed_events',
    eventId,
    markdown,
    {
      item_type: itemType,
      verb: value.verb,
    }
  );
}

/**
 * Handler: Generic Field Event
 */
async function handleGenericFieldEvent(field: string, value: any, pageId: string, internalUserId: string): Promise<void> {
  const eventId = `${pageId}-${field}-${Date.now()}`;
  const markdown = `### Meta Field Event
- **Page ID:** ${pageId}
- **Field:** ${field}
- **Fecha:** ${new Date().toLocaleString()}`;

  await triggerDataIngestion(
    internalUserId,
    'meta_field_events',
    eventId,
    markdown,
    {
      field,
      value_summary: JSON.stringify(value).substring(0, 200),
    }
  );
}

/**
 * Handler: Delivery Event
 */
async function handleDeliveryEvent(event: any, pageId: string, internalUserId: string): Promise<void> {
  const eventId = `delivery-${event.delivery?.mids?.[0] || Date.now()}`;
  
  await triggerDataIngestion(
    internalUserId,
    'meta_delivery_events',
    eventId,
    `Message delivered to ${event.sender?.id}`,
    {
      watermark: event.delivery?.watermark,
      mids: event.delivery?.mids,
    }
  );
}

/**
 * Handler: Read Event
 */
async function handleReadEvent(event: any, pageId: string, internalUserId: string): Promise<void> {
  const eventId = `read-${event.sender?.id}-${event.read?.watermark}`;
  
  await triggerDataIngestion(
    internalUserId,
    'meta_read_events',
    eventId,
    `Messages read by ${event.sender?.id}`,
    {
      watermark: event.read?.watermark,
      sender_id: event.sender?.id,
    }
  );
}

const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: 8,
  limiter: { max: 100, duration: 60000 },
};

export const createMetaWebhookWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.META_WEBHOOKS, processMetaWebhook, workerOptions);
  startMetricsServer({ port: 9104, logger: workerLogger, integrationName: 'meta' });
  workerLogger.info('Meta Webhook Worker started (Palantir mode)');
  return worker;
};

export const shutdownMetaWebhookWorker = async (worker: Worker): Promise<void> => {
  await worker.close();
};

export default createMetaWebhookWorker;