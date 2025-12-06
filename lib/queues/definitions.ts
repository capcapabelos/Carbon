// lib/queues/definitions.ts
/**
 * BullMQ Queue Definitions
 * Centralized queue configuration for webhook processing
 */

import { Queue, QueueOptions } from 'bullmq';
import { getRedisConnection } from './redis';
import { queueLogger } from '@/lib/logger';

/**
 * Queue names as constants
 */
export const QUEUE_NAMES = {
  SHOPIFY_WEBHOOKS: 'shopify-webhooks',
  SLACK_WEBHOOKS: 'slack-webhooks',
  GMAIL_WEBHOOKS: 'gmail-webhooks',
  OUTLOOK_WEBHOOKS: 'outlook-webhooks',
  META_WEBHOOKS: 'meta-webhooks',
  PERSISTENCE_LOW_PRIORITY: 'persistence-low-priority',
} as const;

/**
 * Job priority levels
 */
export enum JobPriority {
  CRITICAL = 1,
  HIGH = 2,
  NORMAL = 3,
  LOW = 4,
}

/**
 * Common queue configuration
 */
const getBaseQueueConfig = (queueName: string): QueueOptions => ({
  connection: getRedisConnection(),
  
  // Default job options
  defaultJobOptions: {
    attempts: 3, // Retry up to 3 times
    backoff: {
      type: 'exponential',
      delay: 1000, // Start with 1 second, then 2s, 4s, 8s...
    },
    removeOnComplete: {
      age: 24 * 3600, // Keep completed jobs for 24 hours
      count: 1000, // Keep max 1000 completed jobs
    },
    removeOnFail: {
      age: 7 * 24 * 3600, // Keep failed jobs for 7 days
      count: 5000, // Keep max 5000 failed jobs
    },
  },

  // Prefix for Redis keys
  prefix: 'bull',
});

/**
 * Shopify Webhooks Queue Configuration
 */
const shopifyQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS).defaultJobOptions,
    attempts: 5, // Shopify webhooks are critical, retry more
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    priority: JobPriority.HIGH,
  },
};

/**
 * Slack Webhooks Queue Configuration
 */
const slackQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.SLACK_WEBHOOKS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.SLACK_WEBHOOKS).defaultJobOptions,
    attempts: 4,
    backoff: {
      type: 'exponential',
      delay: 1500,
    },
    priority: JobPriority.NORMAL,
  },
};

/**
 * Gmail Webhooks Queue Configuration
 */
const gmailQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.GMAIL_WEBHOOKS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.GMAIL_WEBHOOKS).defaultJobOptions,
    attempts: 4,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    priority: JobPriority.NORMAL,
  },
};

/**
 * Outlook Webhooks Queue Configuration
 */
const outlookQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS).defaultJobOptions,
    attempts: 4,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    priority: JobPriority.NORMAL,
  },
};

/**
 * Meta Webhooks Queue Configuration
 */
const metaQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.META_WEBHOOKS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.META_WEBHOOKS).defaultJobOptions,
    attempts: 4,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    priority: JobPriority.NORMAL,
  },
};

/**
 * Persistence (low priority) Queue Configuration
 * Used to offload DB writes / persistence operations asynchronously
 */
const persistenceQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY).defaultJobOptions,
    attempts: 2,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    priority: JobPriority.LOW,
  },
};

/**
 * Queue instances (singletons)
 */
let shopifyWebhooksQueue: Queue | null = null;
let slackWebhooksQueue: Queue | null = null;
let gmailWebhooksQueue: Queue | null = null;
let outlookWebhooksQueue: Queue | null = null;
let metaWebhooksQueue: Queue | null = null;
let persistenceQueue: Queue | null = null;

/**
 * Get or create Shopify Webhooks Queue
 */
export const getShopifyWebhooksQueue = (): Queue => {
  if (!shopifyWebhooksQueue) {
    shopifyWebhooksQueue = new Queue(
      QUEUE_NAMES.SHOPIFY_WEBHOOKS,
      shopifyQueueConfig
    );

    // Event handlers for monitoring
    shopifyWebhooksQueue.on('error', (error) => {
      queueLogger.error(
        { error: error.message, queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS },
        'Queue error'
      );
    });

    shopifyWebhooksQueue.on('waiting', (jobId) => {
      queueLogger.debug(
        { jobId, queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS },
        'Job waiting'
      );
    });

    queueLogger.info(
      { queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS },
      'Queue initialized'
    );
  }

  return shopifyWebhooksQueue;
};

/**
 * Get or create Slack Webhooks Queue
 */
export const getSlackWebhooksQueue = (): Queue => {
  if (!slackWebhooksQueue) {
    slackWebhooksQueue = new Queue(
      QUEUE_NAMES.SLACK_WEBHOOKS,
      slackQueueConfig
    );

    // Event handlers for monitoring
    slackWebhooksQueue.on('error', (error) => {
      queueLogger.error(
        { error: error.message, queue: QUEUE_NAMES.SLACK_WEBHOOKS },
        'Queue error'
      );
    });

    slackWebhooksQueue.on('waiting', (jobId) => {
      queueLogger.debug(
        { jobId, queue: QUEUE_NAMES.SLACK_WEBHOOKS },
        'Job waiting'
      );
    });

    queueLogger.info(
      { queue: QUEUE_NAMES.SLACK_WEBHOOKS },
      'Queue initialized'
    );
  }

  return slackWebhooksQueue;
};

/**
 * Get or create Gmail Webhooks Queue
 */
export const getGmailWebhooksQueue = (): Queue => {
  if (!gmailWebhooksQueue) {
    gmailWebhooksQueue = new Queue(
      QUEUE_NAMES.GMAIL_WEBHOOKS,
      gmailQueueConfig
    );

    // Event handlers for monitoring
    gmailWebhooksQueue.on('error', (error) => {
      queueLogger.error(
        { error: error.message, queue: QUEUE_NAMES.GMAIL_WEBHOOKS },
        'Queue error'
      );
    });

    gmailWebhooksQueue.on('waiting', (jobId) => {
      queueLogger.debug(
        { jobId, queue: QUEUE_NAMES.GMAIL_WEBHOOKS },
        'Job waiting'
      );
    });

    queueLogger.info(
      { queue: QUEUE_NAMES.GMAIL_WEBHOOKS },
      'Queue initialized'
    );
  }

  return gmailWebhooksQueue;
};

/**
 * Get or create Outlook Webhooks Queue
 */
export const getOutlookWebhooksQueue = (): Queue => {
  if (!outlookWebhooksQueue) {
    outlookWebhooksQueue = new Queue(
      QUEUE_NAMES.OUTLOOK_WEBHOOKS,
      outlookQueueConfig
    );

    // Event handlers for monitoring
    outlookWebhooksQueue.on('error', (error) => {
      queueLogger.error(
        { error: error.message, queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS },
        'Queue error'
      );
    });

    outlookWebhooksQueue.on('waiting', (jobId) => {
      queueLogger.debug(
        { jobId, queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS },
        'Job waiting'
      );
    });

    queueLogger.info(
      { queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS },
      'Queue initialized'
    );
  }

  return outlookWebhooksQueue;
};

/**
 * Get or create Meta Webhooks Queue
 */
export const getMetaWebhooksQueue = (): Queue => {
  if (!metaWebhooksQueue) {
    metaWebhooksQueue = new Queue(
      QUEUE_NAMES.META_WEBHOOKS,
      metaQueueConfig
    );

    // Event handlers for monitoring
    metaWebhooksQueue.on('error', (error) => {
      queueLogger.error(
        { error: error.message, queue: QUEUE_NAMES.META_WEBHOOKS },
        'Queue error'
      );
    });

    metaWebhooksQueue.on('waiting', (jobId) => {
      queueLogger.debug(
        { jobId, queue: QUEUE_NAMES.META_WEBHOOKS },
        'Job waiting'
      );
    });

    queueLogger.info(
      { queue: QUEUE_NAMES.META_WEBHOOKS },
      'Queue initialized'
    );
  }

  return metaWebhooksQueue;
};

/**
 * Get or create Persistence Queue
 */
export const getPersistenceQueue = (): Queue => {
  if (!persistenceQueue) {
    persistenceQueue = new Queue(
      QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY,
      persistenceQueueConfig
    );

    persistenceQueue.on('error', (error) => {
      queueLogger.error(
        { error: error.message, queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY },
        'Queue error'
      );
    });

    persistenceQueue.on('waiting', (jobId) => {
      queueLogger.debug(
        { jobId, queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY },
        'Job waiting'
      );
    });

    queueLogger.info({ queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY }, 'Queue initialized');
  }

  return persistenceQueue;
};

/**
 * Get all queues
 */
export const getAllQueues = (): Queue[] => {
  return [
    getShopifyWebhooksQueue(),
    getSlackWebhooksQueue(),
    getGmailWebhooksQueue(),
    getOutlookWebhooksQueue(),
    getMetaWebhooksQueue(),
    getPersistenceQueue(),
  ];
};

/**
 * Close all queues gracefully
 */
export const closeAllQueues = async (): Promise<void> => {
  const queues = [
    shopifyWebhooksQueue,
    slackWebhooksQueue,
    gmailWebhooksQueue,
    outlookWebhooksQueue,
    metaWebhooksQueue,
    persistenceQueue,
  ].filter((q): q is Queue => q !== null);

  queueLogger.info({ count: queues.length }, 'Closing queues...');

  await Promise.all(
    queues.map(async (queue) => {
      try {
        await queue.close();
        queueLogger.info({ queue: queue.name }, 'Queue closed');
      } catch (error) {
        queueLogger.error(
          { error, queue: queue.name },
          'Error closing queue'
        );
      }
    })
  );

  shopifyWebhooksQueue = null;
  slackWebhooksQueue = null;
  gmailWebhooksQueue = null;
  outlookWebhooksQueue = null;
  metaWebhooksQueue = null;
  persistenceQueue = null;
};

/**
 * Get queue metrics
 */
export const getQueueMetrics = async (
  queueName: string
): Promise<Record<string, number>> => {
  let queue: Queue;

  switch (queueName) {
    case QUEUE_NAMES.SHOPIFY_WEBHOOKS:
      queue = getShopifyWebhooksQueue();
      break;
    case QUEUE_NAMES.SLACK_WEBHOOKS:
      queue = getSlackWebhooksQueue();
      break;
    case QUEUE_NAMES.GMAIL_WEBHOOKS:
      queue = getGmailWebhooksQueue();
      break;
    case QUEUE_NAMES.OUTLOOK_WEBHOOKS:
      queue = getOutlookWebhooksQueue();
      break;
    case QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY:
      queue = getPersistenceQueue();
      break;
    default:
      throw new Error(`Unknown queue: ${queueName}`);
  }

  const [waiting, active, completed, failed, delayed] = await Promise.all([
    queue.getWaitingCount(),
    queue.getActiveCount(),
    queue.getCompletedCount(),
    queue.getFailedCount(),
    queue.getDelayedCount(),
  ]);

  return {
    waiting,
    active,
    completed,
    failed,
    delayed,
    total: waiting + active + completed + failed + delayed,
  };
};

/**
 * Pause a queue
 */
export const pauseQueue = async (queueName: string): Promise<void> => {
  let queue: Queue;

  switch (queueName) {
    case QUEUE_NAMES.SHOPIFY_WEBHOOKS:
      queue = getShopifyWebhooksQueue();
      break;
    case QUEUE_NAMES.SLACK_WEBHOOKS:
      queue = getSlackWebhooksQueue();
      break;
    case QUEUE_NAMES.GMAIL_WEBHOOKS:
      queue = getGmailWebhooksQueue();
      break;
    case QUEUE_NAMES.OUTLOOK_WEBHOOKS:
      queue = getOutlookWebhooksQueue();
      break;
    case QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY:
      queue = getPersistenceQueue();
      break;
    default:
      throw new Error(`Unknown queue: ${queueName}`);
  }

  await queue.pause();
  queueLogger.info({ queue: queueName }, 'Queue paused');
};

/**
 * Resume a queue
 */
export const resumeQueue = async (queueName: string): Promise<void> => {
  let queue: Queue;

  switch (queueName) {
    case QUEUE_NAMES.SHOPIFY_WEBHOOKS:
      queue = getShopifyWebhooksQueue();
      break;
    case QUEUE_NAMES.SLACK_WEBHOOKS:
      queue = getSlackWebhooksQueue();
      break;
    case QUEUE_NAMES.GMAIL_WEBHOOKS:
      queue = getGmailWebhooksQueue();
      break;
    case QUEUE_NAMES.OUTLOOK_WEBHOOKS:
      queue = getOutlookWebhooksQueue();
      break;
    case QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY:
      queue = getPersistenceQueue();
      break;
    default:
      throw new Error(`Unknown queue: ${queueName}`);
  }

  await queue.resume();
  queueLogger.info({ queue: queueName }, 'Queue resumed');
};

/**
 * Clean old jobs from a queue
 */
export const cleanQueue = async (
  queueName: string,
  grace: number = 24 * 3600 * 1000 // 24 hours
): Promise<void> => {
  let queue: Queue;

  switch (queueName) {
    case QUEUE_NAMES.SHOPIFY_WEBHOOKS:
      queue = getShopifyWebhooksQueue();
      break;
    case QUEUE_NAMES.SLACK_WEBHOOKS:
      queue = getSlackWebhooksQueue();
      break;
    case QUEUE_NAMES.GMAIL_WEBHOOKS:
      queue = getGmailWebhooksQueue();
      break;
    case QUEUE_NAMES.OUTLOOK_WEBHOOKS:
      queue = getOutlookWebhooksQueue();
      break;
    case QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY:
      queue = getPersistenceQueue();
      break;
    default:
      throw new Error(`Unknown queue: ${queueName}`);
  }

  await Promise.all([
    queue.clean(grace, 100, 'completed'),
    queue.clean(grace * 7, 100, 'failed'), // Keep failed jobs longer
  ]);

  queueLogger.info({ queue: queueName, grace }, 'Queue cleaned');
};

// Graceful shutdown
if (typeof process !== 'undefined') {
  process.on('SIGTERM', async () => {
    queueLogger.info('SIGTERM received, closing queues...');
    await closeAllQueues();
  });

  process.on('SIGINT', async () => {
    queueLogger.info('SIGINT received, closing queues...');
    await closeAllQueues();
  });
}
