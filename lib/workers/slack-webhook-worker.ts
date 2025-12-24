/**
 * Slack Webhook Worker - Versión Final Optimizada
 * * Cambios realizados:
 * - Uso de tabla única 'api_connections' para resolución de contexto.
 * - Mapeo de slack_workspace_id para identificar al dueño (user_id).
 * - Integración con el sistema de persistencia y análisis de IA.
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getOpportunityQueue } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateSlackIdempotencyKey,
} from '@/lib/queues/idempotency';
import { supabase } from '@/lib/token-db';
import {
  recordWebhookProcessed,
  recordDuplicateWebhook,
  recordJobRetry,
  recordJobWaitingTime,
  updateWorkerHealth,
  jobsProcessedCounter,
  workerActiveJobsGauge,
  startMetricsServer,
} from '@/lib/monitoring/metrics';
import {
  captureWebhookError,
  captureWorkerError,
  addBreadcrumb,
} from '@/lib/monitoring/sentry';

interface SlackWebhookData {
  type: string;
  eventType: string;
  teamId: string;
  eventId: string;
  event: any;
  receivedAt: string;
  headers?: Record<string, string>;
}

/**
 * Limpia el texto de Slack para que sea legible por el LLM (Markdown-ish).
 */
function cleanSlackTextForLLM(text: string): string {
  if (!text) return '';
  return text
    .replace(/<@U[A-Z0-9]+>/g, '[@user]')
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .replace(/<([^>|]+)\|([^>]+)>/g, '$2 ($1)')
    .trim();
}

/**
 * TRIGGER DE INTELIGENCIA: Envía el mensaje al Evaluador de Oportunidades.
 */
async function triggerAIAnalysis(internalUserId: string, table: string, id: string, content: string) {
  await getOpportunityQueue().add(
    'evaluate', 
    {
      userId: internalUserId,
      sourceTable: table,
      sourceId: id,
      content: `### Mensaje de Slack\n${content}`,
    },
    { 
      // 🚀 EVITA DUPLICADOS: Si Slack reintenta el webhook, BullMQ lo ignorará
      jobId: `eval:${table}:${id}` 
    }
  );
  workerLogger.info({ internalUserId, sourceId: id }, 'Sent to Opportunity Evaluator');
}
/**
 * Lógica Principal del Worker
 */
async function processSlackWebhook(job: Job<SlackWebhookData>): Promise<void> {
  const endTimer = startTimer('slack-webhook-processing', {
    jobId: job.id,
    eventType: job.data.eventType,
  });
  const startTime = Date.now();

  try {
    workerActiveJobsGauge.inc({ integration: 'slack' });
    
    addBreadcrumb(
      `Processing Slack webhook: ${job.data.eventType}`,
      'webhook',
      'info',
      { jobId: job.id, teamId: job.data.teamId, attempt: job.attemptsMade }
    );
    
    const { eventType, event, teamId, eventId } = job.data;

    if (job.attemptsMade > 0) recordJobRetry(QUEUE_NAMES.SLACK_WEBHOOKS, eventType);

    const waitingTime = (Date.now() - job.timestamp) / 1000;
    recordJobWaitingTime(QUEUE_NAMES.SLACK_WEBHOOKS, waitingTime);

    if (!event) {
      workerLogger.warn({ jobId: job.id }, 'Slack webhook event data is missing');
      return;
    }

    // 1. IDEMPOTENCIA: Evitar procesar mensajes repetidos
    const eventTimestamp = event.ts || event.event_ts || `${Date.now()}`;
    const idempotencyKey = generateSlackIdempotencyKey(eventType, eventId, teamId, eventTimestamp);

    const { isDuplicate } = await checkAndMarkProcessed(idempotencyKey, 86400);
    if (isDuplicate) {
      recordDuplicateWebhook('slack', eventType);
      return;
    }

    // 2. RESOLUCIÓN DE DUEÑO: Buscamos en 'api_connections' usando el teamId
  const { data: connections, error: dbError } = await supabase
      .from('api_connections')
      .select('user_id, access_token, slack_workspace_id')
      .eq('service_type', 'slack')
      .eq('slack_workspace_id', teamId); // teamId es 'T09JZT5KN4X'

    if (dbError) {
      workerLogger.error({ teamId, error: dbError.message }, 'Database error during owner resolution');
      return;
    }

    // Si la base de datos no devuelve nada, logueamos qué intentamos buscar
    if (!connections || connections.length === 0) {
      workerLogger.error(
        {
          teamId,
          searchedTable: 'api_connections',
          searchedColumn: 'slack_workspace_id'
        },
        'No matching connection found. Verify that the slack_workspace_id column contains the correct Team ID.'
      );
      return;
    }

    // Si hay más de uno, tomamos el primero pero avisamos
    if (connections.length > 1) {
      workerLogger.warn(
        { teamId, count: connections.length },
        'Multiple connections found for this Slack team. Using the first one.'
      );
    }

    const connectionData = connections[0];
    const internalUserId = connectionData.user_id;

    // 3. ENRUTAR Y PROCESAR
    await routeSlackWebhook(job.data, internalUserId, connectionData.access_token);

    await job.updateProgress(100);

    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('slack', eventType, 'success', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'slack', status: 'success' });
    
    workerLogger.info({ jobId: job.id, duration: endTimer() }, 'Slack webhook processed successfully');

  } catch (error) {
    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('slack', job.data.eventType, 'failed', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'slack', status: 'failed' });
    if (error instanceof Error) {
      captureWebhookError(error, { source: 'slack', topic: job.data.eventType, jobId: job.id, teamId: job.data.teamId });
    }
    throw error;
  } finally {
    workerActiveJobsGauge.dec({ integration: 'slack' });
  }
}

/**
 * Enrutador de eventos de Slack
 */
async function routeSlackWebhook(data: SlackWebhookData, internalUserId: string, botToken: string): Promise<void> {
  const { eventType, event, teamId } = data;

  switch (eventType) {
    case 'message':
    case 'app_mention':
      await handleMessageLikeEvents(event, teamId, internalUserId, eventType, botToken);
      break;
    case 'reaction_added':
      await handleReactionAdded(event, teamId, internalUserId);
      break;
    default:
      workerLogger.warn({ eventType }, 'Unhandled Slack webhook event type');
  }
}

/**
 * Manejador de Mensajes y Menciones
 */
async function handleMessageLikeEvents(
    event: any,
    teamId: string,
    internalUserId: string,
    type: string,
    botToken: string
): Promise<void> {
  const { channel, user, text, ts, subtype } = event;

  // Ignorar mensajes de bots para evitar bucles infinitos
  if (subtype === 'bot_message' || !user) return;

  const cleanText = cleanSlackTextForLLM(text);
  const table = type === 'app_mention' ? 'slack_mentions' : 'slack_messages';

  // 1. ENCOLAR EN PERSISTENCIA (Base de datos final)
  await getPersistenceQueue().add('persist', {
    table: table,
    record: {
      team_id: teamId,
      user_id: user,
      internal_user_id: internalUserId,
      channel_id: channel,
      message_ts: ts,
      text: cleanText,
      raw_text: text || '',
      // 🚀 CORRECCIÓN AQUÍ: Añadimos message_data que es requerida por la DB
      message_data: event, 
      created_at: new Date(parseFloat(ts) * 1000).toISOString(),
    },
    upsertKeys: ['team_id', 'channel_id', 'message_ts'],
  });

  // 🚀 MEJORA DE IDEMPOTENCIA (Igual que en Gmail)
  await triggerAIAnalysis(internalUserId, table, ts, cleanText);

  if (type === 'app_mention' && botToken) {
    await respondToMention(channel, user, ts, botToken);
  }
}

/**
 * Envía una respuesta simple de "acuse de recibo" en Slack
 */
async function respondToMention(channel: string, user: string, ts: string, botToken: string): Promise<void> {
  try {
    await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${botToken}`
      },
      body: JSON.stringify({
        channel: channel,
        text: `🧠 Hola <@${user}>, he recibido tu señal. Mi cerebro de IA está analizándola...`,
        thread_ts: ts,
      }),
    });
  } catch (error) {
    workerLogger.error({ error }, 'Error responding to Slack mention');
  }
}

/**
 * Manejador de Reacciones
 */
async function handleReactionAdded(event: any, teamId: string, internalUserId: string): Promise<void> {
  await getPersistenceQueue().add('persist', {
    table: 'slack_reactions',
    record: {
      team_id: teamId,
      channel_id: event.item.channel,
      message_ts: event.item.ts,
      user_id: event.user,
      internal_user_id: internalUserId,
      reaction: event.reaction,
      action: 'added',
      created_at: new Date().toISOString(),
    },
    upsertKeys: ['team_id', 'channel_id', 'message_ts', 'user_id', 'reaction'],
  });
}

/**
 * Configuración del Worker de BullMQ
 */
const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: parseInt(process.env.SLACK_WORKER_CONCURRENCY || '10', 10),
  limiter: { max: 200, duration: 1000 },
};

export const createSlackWebhookWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.SLACK_WEBHOOKS, processSlackWebhook, workerOptions);
  
  worker.on('error', (err) => {
    captureWorkerError(err, { workerName: 'slack-webhook-worker', queueName: QUEUE_NAMES.SLACK_WEBHOOKS });
  });

  updateWorkerHealth('slack-webhook-worker', QUEUE_NAMES.SLACK_WEBHOOKS, true);
  
  // Puerto de métricas para Prometheus/Grafana
  startMetricsServer({ port: 9101, logger: workerLogger, integrationName: 'slack' });
  
  return worker;
};

export default createSlackWebhookWorker;