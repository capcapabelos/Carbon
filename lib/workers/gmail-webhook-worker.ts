/**
 * Gmail Webhook Worker
 * Processes Gmail webhook events from the queue with:
 * - HTML to Markdown cleaning for LLM optimization
 * - 🚀 Opportunity Evaluation Trigger (Engranaje de Eventos)
 * - Correct schema mapping (message_id, thread_id)
 * - Retry logic & Idempotency (Global & Per-message)
 * - Anti-Stale Filter (Evita procesar mensajes antiguos)
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getOpportunityQueue } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateGmailIdempotencyKey,
} from '@/lib/queues/idempotency';
import { google } from 'googleapis';
import supabaseAdmin from '@/lib/db/client';
import { getAccessTokenForService } from '@/lib/oauth/tokenService';
import { cleanHtmlForLLM } from '@/lib/utils/llm-cleaner';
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
  const noiseDomains = [
    'idealista.com', 'temuemail.com', 'mail.mrfinan.com', 
    'e.fiverr.com', 'e.cnfans.com', 'info@creditilia.es', 
    'mail.kreditiweb.com', 'hsnstore.com'
  ];

  if (noiseDomains.some((domain) => fromLower.includes(domain))) {
    return { classification: 'BANAL', keywords: 'known_promo_sender' };
  }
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
 * 🚀 TRIGGER DE INTELIGENCIA: Envía el Markdown al Evaluador
 * Usamos el jobId único para evitar que BullMQ procese el mismo ID si ya está en cola.
 */
async function triggerAIAnalysis(internalUserId: string, table: string, id: string, content: string) {
  await getOpportunityQueue().add(
    'evaluate', 
    {
      userId: internalUserId,
      sourceTable: table,
      sourceId: id,
      content: content,
    },
    { 
      // 🚀 CAPA DE SEGURIDAD 2: BullMQ descarta duplicados si el job ID ya existe
      jobId: `eval:${table}:${id}`,
      removeOnComplete: true,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 }
    }
  );
  workerLogger.info({ internalUserId, sourceId: id }, 'Sent to Opportunity Evaluator');
}

/**
 * Process a single Gmail message and enqueue for persistence + evaluation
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

    // 🚀 MEJORA: Anti-Stale Filter
    // Ignoramos correos de más de 24 horas para no re-procesar historial antiguo por error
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
    const importance = getHeaderValue('Importance');
    const rawEmailBody = extractEmailBody(messageDetails.data.payload);
    const threadId = messageDetails.data.threadId;

    // 🚀 MEJORA: Markdown limpio
    const cleanBody = cleanHtmlForLLM(rawEmailBody);

    const { classification, keywords } = await classifyEmailValue(
      subject,
      from,
      cleanBody,
      importance
    );

    if (classification === 'BANAL' || classification === 'SPAM') {
      workerLogger.info({ classification, messageId }, 'Gmail message ignored');
      return;
    }

    workerLogger.info({ classification, messageId }, 'Gmail high-value message detected');

    // 1. PERSISTENCIA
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
        classification: classification,
        metadata: { keywords, importance, received_at: new Date().toISOString() },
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

    // 🚀 2. DISPARO EL ENGRANAJE: El evaluador ahora lee el correo limpio vinculado al usuario
    await triggerAIAnalysis(userId, 'gmail_messages', messageId, `Subject: ${subject}\n\n${cleanBody}`);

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
    
    // Idempotencia de Webhook (Evita procesar la misma notificación de PubSub)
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

    // Consultamos el historial desde el último ID guardado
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
          // 🚀 CAPA DE SEGURIDAD 1: Idempotencia por mensaje individual (Redis)
          // Esto evita procesar el mismo mensaje si aparece en múltiples registros de historial
          const messageKey = `proc_msg:gmail:${message.id}`;
          const { isDuplicate: isMessageDuplicate } = await checkAndMarkProcessed(messageKey, 3600); // Bloqueo por 1 hora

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

    // Actualizamos el historial más reciente para el siguiente webhook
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