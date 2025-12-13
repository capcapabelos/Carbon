/**
 * Slack Webhook Worker
 * Processes Slack webhook events from the queue with:
 * - Retry logic
 * - Error handling
 * - Idempotency
 * - Comprehensive logging
 * - Monitoring & Observability
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateSlackIdempotencyKey,
} from '@/lib/queues/idempotency';
import { createClient } from '@supabase/supabase-js';
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService';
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
 * Slack webhook event data structure
 */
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
 * Process Slack webhook event
 */
async function processSlackWebhook(job: Job<SlackWebhookData>): Promise<void> {
  const endTimer = startTimer('slack-webhook-processing', {
    jobId: job.id,
    eventType: job.data.eventType,
  });
  const startTime = Date.now();

  try {
    // Increment active jobs gauge
    workerActiveJobsGauge.inc({ integration: 'slack' });
    
    // Add Sentry breadcrumb
    addBreadcrumb(
      `Processing Slack webhook: ${job.data.eventType}`,
      'webhook',
      'info',
      {
        jobId: job.id,
        teamId: job.data.teamId,
        attempt: job.attemptsMade,
      }
    );
    
    workerLogger.info(
      {
        jobId: job.id,
        eventType: job.data.eventType,
        teamId: job.data.teamId,
        attempt: job.attemptsMade,
      },
      'Processing Slack webhook'
    );

    // Record retry if applicable
    if (job.attemptsMade > 0) {
      recordJobRetry(QUEUE_NAMES.SLACK_WEBHOOKS, job.data.eventType);
    }

    // Calculate waiting time
    const waitingTime = (Date.now() - job.timestamp) / 1000;
    recordJobWaitingTime(QUEUE_NAMES.SLACK_WEBHOOKS, waitingTime);

    // 0. Validate event data exists
    if (!job.data.event) {
      workerLogger.warn(
        {
          jobId: job.id,
          eventType: job.data.eventType,
          teamId: job.data.teamId,
        },
        'Slack webhook event data is missing, skipping'
      );
      return;
    }

    // 1. Idempotency check
    // Safely extract timestamp from event object
    const eventTimestamp = job.data.event?.ts || job.data.event?.event_ts || `${Date.now()}`;
    
    const idempotencyKey = generateSlackIdempotencyKey(
      job.data.eventType,
      job.data.eventId,
      job.data.teamId,
      eventTimestamp
    );

    const { isDuplicate, marked } = await checkAndMarkProcessed(
      idempotencyKey,
      86400, // 24 hours
      {
        jobId: job.id,
        eventType: job.data.eventType,
        teamId: job.data.teamId,
      }
    );

    if (isDuplicate) {
      workerLogger.info(
        { jobId: job.id, idempotencyKey },
        'Duplicate Slack webhook detected, skipping'
      );
      
      // Record duplicate metric
      recordDuplicateWebhook('slack', job.data.eventType);
      
      return;
    }

    // 2. Process based on event type
    await routeSlackWebhook(job.data);

    // 3. Update job progress
    await job.updateProgress(100);

    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record successful processing
    recordWebhookProcessed('slack', job.data.eventType, 'success', durationSeconds);
    
    // Record worker-level metrics
    jobsProcessedCounter.inc({ integration: 'slack', status: 'success' });
    jobDurationHistogram.observe({ integration: 'slack' }, durationSeconds);
    
    workerLogger.info(
      {
        jobId: job.id,
        eventType: job.data.eventType,
        duration,
      },
      'Slack webhook processed successfully'
    );
  } catch (error) {
    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record failed processing
    recordWebhookProcessed('slack', job.data.eventType, 'failed', durationSeconds);
    recordWebhookFailure(
      'slack',
      job.data.eventType,
      error instanceof Error ? error.name : 'UnknownError'
    );
    
    // Record worker-level failure metrics
    jobsProcessedCounter.inc({ integration: 'slack', status: 'failed' });
    jobDurationHistogram.observe({ integration: 'slack' }, durationSeconds);
    
    // Capture error in Sentry
    if (error instanceof Error) {
      captureWebhookError(error, {
        source: 'slack',
        topic: job.data.eventType,
        jobId: job.id,
        attempt: job.attemptsMade,
        teamId: job.data.teamId,
        eventId: job.data.eventId,
      });
    }

    workerLogger.error(
      {
        jobId: job.id,
        eventType: job.data.eventType,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        duration,
        attempt: job.attemptsMade,
      },
      'Error processing Slack webhook'
    );

    // Re-throw to trigger retry
    throw error;
  } finally {
    // Decrement active jobs gauge
    workerActiveJobsGauge.dec({ integration: 'slack' });
  }
}

/**
 * Route Slack webhook to appropriate handler
 */
async function routeSlackWebhook(data: SlackWebhookData): Promise<void> {
  const { eventType, event, teamId } = data;

  workerLogger.debug({ eventType, teamId }, `Routing Slack webhook: ${eventType}`);

  switch (eventType) {
    case 'message':
      await handleMessage(event, teamId);
      break;

    case 'app_mention':
      await handleAppMention(event, teamId);
      break;

    case 'reaction_added':
      await handleReactionAdded(event, teamId);
      break;

    case 'reaction_removed':
      await handleReactionRemoved(event, teamId); // <-- Refactorizado
      break;

    case 'channel_created':
      await handleChannelCreated(event, teamId);
      break;

    case 'channel_deleted':
      await handleChannelDeleted(event, teamId); // <-- Refactorizado
      break;

    case 'member_joined_channel':
      await handleMemberJoinedChannel(event, teamId);
      break;

    case 'member_left_channel':
      await handleMemberLeftChannel(event, teamId); // <-- Refactorizado
      break;

    case 'file_shared':
      await handleFileShared(event, teamId);
      break;

    case 'team_join':
      await handleTeamJoin(event, teamId);
      break;

    default:
      workerLogger.warn({ eventType }, 'Unhandled Slack webhook event type');
  }
}

/**
 * Handler: Message Event
 */
async function handleMessage(event: any, teamId: string): Promise<void> {
  const { channel, user, text, ts, subtype } = event;

  // Ignore bot messages to prevent loops
  if (subtype === 'bot_message' || !user) {
    return;
  }

  workerLogger.info(
    { teamId, channel, user, messageTs: ts },
    'Processing message event'
  );

  // Store message in database via persistence queue (idempotent upsert)
  await getPersistenceQueue().add('persist', {
    table: 'slack_messages',
    record: {
      team_id: teamId,
      channel_id: channel,
      user_id: user,
      message_ts: ts,
      text: text || '',
      message_data: event,
      created_at: new Date(parseFloat(ts) * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['team_id', 'channel_id', 'message_ts'],
  });

  // Check if message needs response
  if (text && shouldRespond(text, channel)) {
    await respondToMessage(event, teamId);
  }

  workerLogger.info({ teamId, channel, messageTs: ts }, 'Message processed');
}

/**
 * Handler: App Mention Event
 */
async function handleAppMention(event: any, teamId: string): Promise<void> {
  const { channel, user, text, ts } = event;

  workerLogger.info(
    { teamId, channel, user, messageTs: ts },
    'Processing app mention'
  );

  // Store mention via persistence queue
  await getPersistenceQueue().add('persist', {
    table: 'slack_mentions',
    record: {
      team_id: teamId,
      channel_id: channel,
      user_id: user,
      message_ts: ts,
      text: text || '',
      event_data: event,
      created_at: new Date(parseFloat(ts) * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['team_id', 'channel_id', 'message_ts'],
  });

  // Always respond to mentions
  await respondToMention(event, teamId);

  workerLogger.info({ teamId, channel, messageTs: ts }, 'App mention processed');
}

/**
 * Handler: Reaction Added
 */
async function handleReactionAdded(event: any, teamId: string): Promise<void> {
  const { reaction, user, item } = event;

  workerLogger.info(
    { teamId, reaction, user, channel: item.channel },
    'Processing reaction added'
  );

  // Store reaction via persistence queue
  await getPersistenceQueue().add('persist', {
    table: 'slack_reactions',
    record: {
      team_id: teamId,
      channel_id: item.channel,
      message_ts: item.ts,
      user_id: user,
      reaction: reaction,
      action: 'added',
      event_data: event,
      created_at: new Date().toISOString(),
    },
    upsertKeys: ['team_id', 'channel_id', 'message_ts', 'user_id', 'reaction'],
  });

  workerLogger.info({ teamId, reaction }, 'Reaction added processed');
}

/**
 * Handler: Reaction Removed
 * ✅ REFACTORIZADO: Migrado a la cola de persistencia usando job.name='delete'.
 */
async function handleReactionRemoved(event: any, teamId: string): Promise<void> {
  const { reaction, user, item } = event;

  workerLogger.info(
    { teamId, reaction, user, channel: item.channel },
    'Processing reaction removed'
  );

  // --- CÓDIGO ELIMINADO: Escritura directa a Supabase ---
  
  // ✅ NUEVA LÓGICA: Encolar la eliminación con job.name='delete'
  // Se usa el payload para especificar las condiciones WHERE del DELETE en el Persistence Worker.
  await getPersistenceQueue().add('delete', { 
    table: 'slack_reactions',
    record: {
      team_id: teamId,
      channel_id: item.channel,
      message_ts: item.ts,
      user_id: user,
      reaction: reaction,
    },
  });

  workerLogger.info({ teamId, reaction }, 'Reaction removed enqueued for deletion');
}

/**
 * Handler: Channel Created
 */
async function handleChannelCreated(event: any, teamId: string): Promise<void> {
  const { channel } = event;

  workerLogger.info(
    { teamId, channelId: channel.id, channelName: channel.name },
    'Processing channel created'
  );

  // Store channel via persistence queue
  await getPersistenceQueue().add('persist', {
    table: 'slack_channels',
    record: {
      team_id: teamId,
      channel_id: channel.id,
      channel_name: channel.name,
      is_channel: channel.is_channel,
      is_private: channel.is_private,
      channel_data: channel,
      created_at: new Date(channel.created * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['team_id', 'channel_id'],
  });

  workerLogger.info({ teamId, channelId: channel.id }, 'Channel created processed');
}

/**
 * Handler: Channel Deleted
 * ✅ REFACTORIZADO: Migrado a la cola de persistencia (soft delete via upsert/update).
 */
async function handleChannelDeleted(event: any, teamId: string): Promise<void> {
  const { channel } = event;

  workerLogger.info({ teamId, channelId: channel }, 'Processing channel deleted');

  // --- CÓDIGO ELIMINADO: Escritura directa a Supabase ---
  
  // ✅ NUEVA LÓGICA: Encolar el soft delete (UPDATE) en la cola de persistencia.
  // Usamos upsertKeys con las claves primarias para asegurar que actualiza el registro existente.
  await getPersistenceQueue().add('persist', {
    table: 'slack_channels',
    record: {
      team_id: teamId,
      channel_id: channel, // La clave para el WHERE
      deleted_at: new Date().toISOString(), // El valor a actualizar
    },
    upsertKeys: ['team_id', 'channel_id'],
  });

  workerLogger.info({ teamId, channelId: channel }, 'Channel deleted enqueued for soft delete');
}

/**
 * Handler: Member Joined Channel
 */
async function handleMemberJoinedChannel(event: any, teamId: string): Promise<void> {
  const { user, channel } = event;

  workerLogger.info({ teamId, user, channel }, 'Processing member joined channel');

  // Store channel member via persistence queue
  await getPersistenceQueue().add('persist', {
    table: 'slack_channel_members',
    record: {
      team_id: teamId,
      channel_id: channel,
      user_id: user,
      joined_at: new Date().toISOString(),
      is_member: true,
    },
    upsertKeys: ['team_id', 'channel_id', 'user_id'],
  });

  workerLogger.info({ teamId, user, channel }, 'Member joined processed');
}

/**
 * Handler: Member Left Channel
 * ✅ REFACTORIZADO: Migrado a la cola de persistencia (soft delete via upsert/update).
 */
async function handleMemberLeftChannel(event: any, teamId: string): Promise<void> {
  const { user, channel } = event;

  workerLogger.info({ teamId, user, channel }, 'Processing member left channel');

  // --- CÓDIGO ELIMINADO: Escritura directa a Supabase ---

  // ✅ NUEVA LÓGICA: Encolar el soft delete (UPDATE) en la cola de persistencia.
  // Usamos upsertKeys con las claves primarias para asegurar que actualiza el registro existente.
  await getPersistenceQueue().add('persist', {
    table: 'slack_channel_members',
    record: {
      team_id: teamId,
      channel_id: channel,
      user_id: user,
      is_member: false, // El valor a actualizar
      left_at: new Date().toISOString(), // El valor a actualizar
    },
    upsertKeys: ['team_id', 'channel_id', 'user_id'],
  });

  workerLogger.info({ teamId, user, channel }, 'Member left enqueued for soft delete');
}

/**
 * Handler: File Shared
 */
async function handleFileShared(event: any, teamId: string): Promise<void> {
  const { file_id, user_id, channel_id } = event;

  workerLogger.info({ teamId, fileId: file_id, userId: user_id }, 'Processing file shared');

  // Store file via persistence queue
  await getPersistenceQueue().add('persist', {
    table: 'slack_files',
    record: {
      team_id: teamId,
      file_id: file_id,
      user_id: user_id,
      channel_id: channel_id,
      event_data: event,
      created_at: new Date().toISOString(),
    },
    upsertKeys: ['team_id', 'file_id'],
  });

  workerLogger.info({ teamId, fileId: file_id }, 'File shared processed');
}

/**
 * Handler: Team Join
 */
async function handleTeamJoin(event: any, teamId: string): Promise<void> {
  const { user } = event;

  workerLogger.info({ teamId, userId: user.id }, 'Processing team join');

  // Store user via persistence queue
  await getPersistenceQueue().add('persist', {
    table: 'slack_users',
    record: {
      team_id: teamId,
      user_id: user.id,
      user_name: user.name,
      real_name: user.real_name,
      email: user.profile?.email,
      user_data: user,
      joined_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['team_id', 'user_id'],
  });

  workerLogger.info({ teamId, userId: user.id }, 'Team join processed');
}

/**
 * Helper: Determine if message needs response
 */
function shouldRespond(text: string, channel: string): boolean {
  const lowerText = text.toLowerCase();

  // Direct messages always get responses
  if (channel.startsWith('D')) {
    return true;
  }

  // Keywords that trigger responses
  const keywords = ['help', 'ayuda', 'urgent', 'urgente', 'support', 'soporte'];
  return keywords.some((keyword) => lowerText.includes(keyword));
}

/**
 * Helper: Respond to message
 */
async function respondToMessage(event: any, teamId: string): Promise<void> {
  try {
    const { accessToken: botToken } = await getBotTokenForWorkspace(teamId, 'slack');

    if (!botToken) {
      workerLogger.error({ teamId }, 'No bot token found for team');
      return;
    }

    const response = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${botToken}`,
      },
      body: JSON.stringify({
        channel: event.channel,
        text: `Hi <@${event.user}>! I'm here to help. What can I do for you?`,
        thread_ts: event.ts,
      }),
    });

    const data = await response.json();

    if (!data.ok) {
      workerLogger.error({ teamId, error: data.error }, 'Failed to post message');
    } else {
      workerLogger.info({ teamId, channel: event.channel }, 'Response sent');
    }
  } catch (error) {
    workerLogger.error({ teamId, error }, 'Error responding to message');
  }
}

/**
 * Helper: Respond to mention
 */
async function respondToMention(event: any, teamId: string): Promise<void> {
  try {
    const { accessToken: botToken } = await getBotTokenForWorkspace(teamId, 'slack');

    if (!botToken) {
      workerLogger.error({ teamId }, 'No bot token found for team');
      return;
    }

    const response = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${botToken}`,
      },
      body: JSON.stringify({
        channel: event.channel,
        text: `Thanks for mentioning me, <@${event.user}>! How can I assist you?`,
        thread_ts: event.ts,
      }),
    });

    const data = await response.json();

    if (!data.ok) {
      workerLogger.error({ teamId, error: data.error }, 'Failed to post mention response');
    } else {
      workerLogger.info({ teamId, channel: event.channel }, 'Mention response sent');
    }
  } catch (error) {
    workerLogger.error({ teamId, error }, 'Error responding to mention');
  }
}

/**
 * Worker configuration
 */
const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: parseInt(process.env.SLACK_WORKER_CONCURRENCY || '10', 10),
  limiter: {
    max: parseInt(process.env.SLACK_WORKER_MAX_JOBS || '200', 10),
    duration: 1000, // per second
  },
};

/**
 * Create and start Slack webhook worker
 */
export const createSlackWebhookWorker = (): Worker => {
  const worker = new Worker(
    QUEUE_NAMES.SLACK_WEBHOOKS,
    processSlackWebhook,
    workerOptions
  );

  // Event handlers
  worker.on('completed', (job) => {
    workerLogger.info(
      { jobId: job.id, returnValue: job.returnvalue },
      'Job completed'
    );
  });

  worker.on('failed', (job, err) => {
    workerLogger.error(
      {
        jobId: job?.id,
        error: err.message,
        attempts: job?.attemptsMade,
      },
      'Job failed'
    );
  });

  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, 'Worker error');
    
    // Update health status on error
    updateWorkerHealth('slack-webhook-worker', QUEUE_NAMES.SLACK_WEBHOOKS, false);
    
    // Capture in Sentry
    captureWorkerError(err, {
      workerName: 'slack-webhook-worker',
      queueName: QUEUE_NAMES.SLACK_WEBHOOKS,
    });
  });

  worker.on('stalled', (jobId) => {
    workerLogger.warn({ jobId }, 'Job stalled');
  });

  workerLogger.info(
    { queue: QUEUE_NAMES.SLACK_WEBHOOKS, concurrency: workerOptions.concurrency },
    'Slack webhook worker started'
  );

  // Update health status
  updateWorkerHealth('slack-webhook-worker', QUEUE_NAMES.SLACK_WEBHOOKS, true);
  setWorkerConcurrency('slack-webhook-worker', workerOptions.concurrency || 1);

  // Start metrics server
  const metricsPort = parseInt(process.env.METRICS_PORT || '9101', 10);
  startMetricsServer({
    port: metricsPort,
    logger: workerLogger,
    integrationName: 'slack',
  });

  return worker;
};

/**
 * Graceful shutdown
 */
export const shutdownSlackWebhookWorker = async (worker: Worker): Promise<void> => {
  workerLogger.info('Shutting down Slack webhook worker...');
  
  // Update health status
  updateWorkerHealth('slack-webhook-worker', QUEUE_NAMES.SLACK_WEBHOOKS, false);
  
  // Stop metrics server
  try {
    await stopMetricsServer('slack');
  } catch (error) {
    workerLogger.warn({ error }, 'Error stopping metrics server');
  }
  
  await worker.close();
  workerLogger.info('Slack webhook worker shut down');
};