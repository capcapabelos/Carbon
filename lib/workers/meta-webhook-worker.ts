/**
 * Meta (Facebook/Instagram) Webhook Worker
 * Processes Meta webhook events from the queue with:
 * - HTML/Text to Markdown cleaning for LLM optimization
 * - 🚀 Opportunity Evaluation Trigger (Engranaje de Eventos)
 * - Internal User Resolution for Cross-App mapping
 * - Unified persistence for Feed, Comments, and Messages
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getOpportunityQueue } from '@/lib/queues/definitions'; 
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateMetaIdempotencyKey,
} from '@/lib/queues/idempotency';
import { supabase } from '@/lib/token-db'; // Cliente para resolver el owner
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

/**
 * Meta webhook event data structure
 */
interface MetaWebhookData {
  object: string; 
  entry: Array<{
    id: string; // Page ID or Instagram Account ID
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
 * 🚀 MEJORA: Genera un contexto Markdown para que el Orquestador LLM 
 * entienda el origen social del evento.
 */
function generateMetaMarkdown(source: 'FEED' | 'COMMENT' | 'MESSENGER', content: string, pageId: string): string {
  const cleanContent = cleanHtmlForLLM(content);
  return `### Evento Meta (${source})
- **Page ID:** ${pageId}
- **Contenido:** ${cleanContent}
- **Fecha:** ${new Date().toLocaleString()}`;
}

/**
 * 🚀 TRIGGER DE INTELIGENCIA: Envía el evento de Meta al Evaluador
 * Vinculamos el internalUserId para que el "Cerebro" conecte los puntos.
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

    // Procesamos cada entrada
    for (const item of entry) {
      // 🔍 RESOLUCIÓN DE DUEÑO: Obtenemos el internal_user_id (UUID)
      // Buscamos en la tabla donde guardas las páginas de Facebook / Cuentas de IG vinculadas
      const { data: metaData } = await supabase
        .from('meta_connected_pages')
        .select('user_id')
        .eq('page_id', item.id)
        .single();

      const internalUserId = metaData?.user_id;

      if (!internalUserId) {
        workerLogger.error({ pageId: item.id }, 'Internal user context not found for Meta Page');
        continue; // Saltamos a la siguiente entrada si no sabemos de quién es
      }

      await processMetaEntry(item, object, job.id || 'unknown', internalUserId);
    }

    await job.updateProgress(100);

    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('meta', object, 'success', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'meta', status: 'success' });
    
    workerLogger.info({ jobId: job.id, duration: endTimer() }, 'Meta webhook processed successfully');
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
      // 🚀 CLAVE: Diferenciar si es un comentario o un post
      if (value.item === 'comment') {
        workerLogger.info({ commentId: value.comment_id }, 'Processing COMMENT via feed field');
        await handleCommentEvent(value, pageId, internalUserId);
      } else if (value.item === 'post' || value.item === 'status') {
        workerLogger.info({ postId: value.post_id }, 'Processing POST via feed field');
        await handleFeedEvent(value, pageId, internalUserId);
      } else {
        workerLogger.debug({ item: value.item }, 'Other feed activity ignored');
      }
    } else {
      workerLogger.debug({ field }, 'Non-feed field ignored');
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
      message_data: value, // MEJORA: Evita errores de restricción NOT NULL
      created_at: new Date().toISOString(),
    },
    upsertKeys: ['post_id'],
  });

  await triggerAIAnalysis(internalUserId, 'meta_feed_events', postId, markdown);
}

/**
 * Handler: Comment Event
 */
async function handleCommentEvent(value: any, pageId: string, internalUserId: string): Promise<void> {
  const commentId = value.comment_id;
  const markdown = generateMetaMarkdown('COMMENT', value.message || '', pageId);

  await getPersistenceQueue().add('persist', {
    table: 'meta_comment_events',
    record: {
      page_id: pageId,
      user_id: internalUserId,
      comment_id: commentId,
      post_id: value.post_id,
      body_content: markdown,
      from_name: value.from?.name,
      message_data: value, // MEJORA: Evita errores de restricción NOT NULL
      created_at: new Date().toISOString(),
    },
    upsertKeys: ['comment_id'],
  });

  await triggerAIAnalysis(internalUserId, 'meta_comment_events', commentId, markdown);
}

/**
 * Handler: Message Event (Messenger)
 */
async function handleMessageEvent(message: any, senderId: string, pageId: string, timestamp: number, internalUserId: string): Promise<void> {
  if (senderId === pageId) return;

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
      message_data: message, // 🚀 FIX: Se añade este campo para cumplir con la restricción de Supabase
      created_at: new Date(timestamp).toISOString(),
    },
    upsertKeys: ['message_id'],
  });

  await triggerAIAnalysis(internalUserId, 'meta_messages', mid, markdown);
}

const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: 8,
  limiter: { max: 100, duration: 60000 },
};

export const createMetaWebhookWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.META_WEBHOOKS, processMetaWebhook, workerOptions);
  startMetricsServer({ port: 9104, logger: workerLogger, integrationName: 'meta' });
  return worker;
};

export const shutdownMetaWebhookWorker = async (worker: Worker): Promise<void> => {
  await worker.close();
};

export default createMetaWebhookWorker;