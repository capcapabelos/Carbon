/**
 * BullMQ Queue Definitions
 * Centralized queue configuration for webhook processing, AI orchestration,
 * Cloud API services, and Business Profile synchronization.
 * 
 * v2.1 - Cloud API Edition: Added CLOUDFLARE, HUBSPOT, FIGMA queues
 * v2.0 - Palantir Edition: Added DATA_INGESTION, deprecated OPPORTUNITY_EVALUATION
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
  
  // ============================================
  // 📥 DATA INGESTION (Palantir Philosophy)
  // ============================================
  DATA_INGESTION: 'data-ingestion',
  
  // 🚨 DEPRECATED - Use DATA_INGESTION instead
  OPPORTUNITY_EVALUATION: 'opportunity-evaluation', 
  
  ORCHESTRATOR_BATCH: 'orchestrator-batch', 
  WORKFLOW_EXECUTION: 'workflow-execution',
  PROFILE_SYNC: 'profile-sync',

  // ============================================
  // ☁️ CLOUD API SERVICES (v2.1)
  // These queues are consumed by standalone workers
  // (cloudflare-worker, hubspot-worker, figma-worker)
  // Jobs are dispatched by connect route + polling scheduler
  // ============================================
  CLOUDFLARE_POLLING: 'cloudflare-polling',
  HUBSPOT_POLLING: 'hubspot-polling',
  FIGMA_POLLING: 'figma-polling',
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
  
  defaultJobOptions: {
    attempts: 3, 
    backoff: {
      type: 'exponential',
      delay: 1000, 
    },
    removeOnComplete: {
      age: 24 * 3600, 
      count: 1000, 
    },
    removeOnFail: {
      age: 7 * 24 * 3600, 
      count: 5000, 
    },
  },

  prefix: 'bull',
});

/**
 * 👤 Business Profile Sync Queue Configuration
 */
const profileSyncQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC).defaultJobOptions,
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 10000, 
    },
    priority: JobPriority.NORMAL,
  },
};

/**
 * 📥 Data Ingestion Queue Configuration (Palantir)
 */
const dataIngestionQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION).defaultJobOptions,
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000, 
    },
    priority: JobPriority.NORMAL,
    removeOnComplete: {
      age: 12 * 3600,
      count: 5000,
    },
  },
};

/**
 * AI Opportunity Evaluation Queue Configuration
 * @deprecated Use dataIngestionQueueConfig instead
 */
const opportunityQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.OPPORTUNITY_EVALUATION),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.OPPORTUNITY_EVALUATION).defaultJobOptions,
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000, 
    },
    priority: JobPriority.HIGH, 
  },
};

/**
 * 🧠 Orchestrator Batch Queue Configuration
 */
const orchestratorBatchQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.ORCHESTRATOR_BATCH),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.ORCHESTRATOR_BATCH).defaultJobOptions,
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    priority: JobPriority.CRITICAL,
    removeOnComplete: true,
  },
};

/**
 * ⚡ Workflow Execution Queue Configuration
 */
const workflowExecutionQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION).defaultJobOptions,
    attempts: 2,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    priority: JobPriority.HIGH,
  },
};

/**
 * Shopify Webhooks Queue Configuration
 */
const shopifyQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS).defaultJobOptions,
    attempts: 5, 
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
 * ☁️ Cloud API Service Queue Configuration (shared for Cloudflare, HubSpot, Figma)
 * These are lightweight queues — workers do the heavy lifting, queue just dispatches.
 */
const cloudApiQueueConfig = (queueName: string): QueueOptions => ({
  ...getBaseQueueConfig(queueName),
  defaultJobOptions: {
    ...getBaseQueueConfig(queueName).defaultJobOptions,
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    priority: JobPriority.NORMAL,
    removeOnComplete: {
      age: 12 * 3600,
      count: 500,
    },
    removeOnFail: {
      age: 3 * 24 * 3600,
      count: 200,
    },
  },
});

/**
 * Queue instances (singletons)
 */
let shopifyWebhooksQueue: Queue | null = null;
let slackWebhooksQueue: Queue | null = null;
let gmailWebhooksQueue: Queue | null = null;
let outlookWebhooksQueue: Queue | null = null;
let metaWebhooksQueue: Queue | null = null;
let persistenceQueue: Queue | null = null;
let dataIngestionQueue: Queue | null = null;
let opportunityQueue: Queue | null = null; // deprecated
let orchestratorBatchQueue: Queue | null = null;
let workflowExecutionQueue: Queue | null = null;
let profileSyncQueue: Queue | null = null;
let cloudflarePollingQueue: Queue | null = null;
let hubspotPollingQueue: Queue | null = null;
let figmaPollingQueue: Queue | null = null;

// ============================================================================
// QUEUE GETTERS
// ============================================================================

export const getProfileSyncQueue = (): Queue => {
  if (!profileSyncQueue) {
    profileSyncQueue = new Queue(QUEUE_NAMES.PROFILE_SYNC, profileSyncQueueConfig);
    profileSyncQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue initialized');
  }
  return profileSyncQueue;
};

export const getDataIngestionQueue = (): Queue => {
  if (!dataIngestionQueue) {
    dataIngestionQueue = new Queue(QUEUE_NAMES.DATA_INGESTION, dataIngestionQueueConfig);
    dataIngestionQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue initialized (Palantir mode)');
  }
  return dataIngestionQueue;
};

/** @deprecated Use getDataIngestionQueue() instead */
export const getOpportunityQueue = (): Queue => {
  queueLogger.warn({ queue: QUEUE_NAMES.OPPORTUNITY_EVALUATION }, 'DEPRECATED: Use getDataIngestionQueue() instead');
  if (!opportunityQueue) {
    opportunityQueue = new Queue(QUEUE_NAMES.OPPORTUNITY_EVALUATION, opportunityQueueConfig);
    opportunityQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.OPPORTUNITY_EVALUATION }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.OPPORTUNITY_EVALUATION }, 'Queue initialized (DEPRECATED)');
  }
  return opportunityQueue;
};

export const getOrchestratorQueue = (): Queue => {
  if (!orchestratorBatchQueue) {
    orchestratorBatchQueue = new Queue(QUEUE_NAMES.ORCHESTRATOR_BATCH, orchestratorBatchQueueConfig);
    orchestratorBatchQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.ORCHESTRATOR_BATCH }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.ORCHESTRATOR_BATCH }, 'Queue initialized');
  }
  return orchestratorBatchQueue;
};

export const getWorkflowExecutionQueue = (): Queue => {
  if (!workflowExecutionQueue) {
    workflowExecutionQueue = new Queue(QUEUE_NAMES.WORKFLOW_EXECUTION, workflowExecutionQueueConfig);
    workflowExecutionQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.WORKFLOW_EXECUTION }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.WORKFLOW_EXECUTION }, 'Queue initialized');
  }
  return workflowExecutionQueue;
};

export const getShopifyWebhooksQueue = (): Queue => {
  if (!shopifyWebhooksQueue) {
    shopifyWebhooksQueue = new Queue(QUEUE_NAMES.SHOPIFY_WEBHOOKS, shopifyQueueConfig);
    shopifyWebhooksQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS }, 'Queue initialized');
  }
  return shopifyWebhooksQueue;
};

export const getSlackWebhooksQueue = (): Queue => {
  if (!slackWebhooksQueue) {
    slackWebhooksQueue = new Queue(QUEUE_NAMES.SLACK_WEBHOOKS, slackQueueConfig);
    slackWebhooksQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.SLACK_WEBHOOKS }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.SLACK_WEBHOOKS }, 'Queue initialized');
  }
  return slackWebhooksQueue;
};

export const getGmailWebhooksQueue = (): Queue => {
  if (!gmailWebhooksQueue) {
    gmailWebhooksQueue = new Queue(QUEUE_NAMES.GMAIL_WEBHOOKS, gmailQueueConfig);
    gmailWebhooksQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.GMAIL_WEBHOOKS }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.GMAIL_WEBHOOKS }, 'Queue initialized');
  }
  return gmailWebhooksQueue;
};

export const getOutlookWebhooksQueue = (): Queue => {
  if (!outlookWebhooksQueue) {
    outlookWebhooksQueue = new Queue(QUEUE_NAMES.OUTLOOK_WEBHOOKS, outlookQueueConfig);
    outlookWebhooksQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS }, 'Queue initialized');
  }
  return outlookWebhooksQueue;
};

export const getMetaWebhooksQueue = (): Queue => {
  if (!metaWebhooksQueue) {
    metaWebhooksQueue = new Queue(QUEUE_NAMES.META_WEBHOOKS, metaQueueConfig); 
    metaWebhooksQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.META_WEBHOOKS }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.META_WEBHOOKS }, 'Queue initialized');
  }
  return metaWebhooksQueue;
};

export const getPersistenceQueue = (): Queue => {
  if (!persistenceQueue) {
    persistenceQueue = new Queue(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, persistenceQueueConfig);
    persistenceQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY }, 'Queue initialized');
  }
  return persistenceQueue;
};

// ============================================================================
// CLOUD API QUEUE GETTERS (v2.1)
// ============================================================================

export const getCloudflarePollingQueue = (): Queue => {
  if (!cloudflarePollingQueue) {
    cloudflarePollingQueue = new Queue(QUEUE_NAMES.CLOUDFLARE_POLLING, cloudApiQueueConfig(QUEUE_NAMES.CLOUDFLARE_POLLING));
    cloudflarePollingQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.CLOUDFLARE_POLLING }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.CLOUDFLARE_POLLING }, 'Queue initialized');
  }
  return cloudflarePollingQueue;
};

export const getHubSpotPollingQueue = (): Queue => {
  if (!hubspotPollingQueue) {
    hubspotPollingQueue = new Queue(QUEUE_NAMES.HUBSPOT_POLLING, cloudApiQueueConfig(QUEUE_NAMES.HUBSPOT_POLLING));
    hubspotPollingQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.HUBSPOT_POLLING }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.HUBSPOT_POLLING }, 'Queue initialized');
  }
  return hubspotPollingQueue;
};

export const getFigmaPollingQueue = (): Queue => {
  if (!figmaPollingQueue) {
    figmaPollingQueue = new Queue(QUEUE_NAMES.FIGMA_POLLING, cloudApiQueueConfig(QUEUE_NAMES.FIGMA_POLLING));
    figmaPollingQueue.on('error', (error) => {
      queueLogger.error({ error: error.message, queue: QUEUE_NAMES.FIGMA_POLLING }, 'Queue error');
    });
    queueLogger.info({ queue: QUEUE_NAMES.FIGMA_POLLING }, 'Queue initialized');
  }
  return figmaPollingQueue;
};

// ============================================================================
// AGGREGATE FUNCTIONS
// ============================================================================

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
    getDataIngestionQueue(),
    getOrchestratorQueue(),
    getWorkflowExecutionQueue(),
    getProfileSyncQueue(),
    getCloudflarePollingQueue(),
    getHubSpotPollingQueue(),
    getFigmaPollingQueue(),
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
    dataIngestionQueue,
    opportunityQueue,
    orchestratorBatchQueue,
    workflowExecutionQueue,
    profileSyncQueue,
    cloudflarePollingQueue,
    hubspotPollingQueue,
    figmaPollingQueue,
  ].filter((q): q is Queue => q !== null);

  queueLogger.info({ count: queues.length }, 'Closing queues...');

  await Promise.all(
    queues.map(async (queue) => {
      try {
        await queue.close();
        queueLogger.info({ queue: queue.name }, 'Queue closed');
      } catch (error) {
        queueLogger.error({ error, queue: queue.name }, 'Error closing queue');
      }
    })
  );

  shopifyWebhooksQueue = null;
  slackWebhooksQueue = null;
  gmailWebhooksQueue = null;
  outlookWebhooksQueue = null;
  metaWebhooksQueue = null;
  persistenceQueue = null;
  dataIngestionQueue = null;
  opportunityQueue = null;
  orchestratorBatchQueue = null;
  workflowExecutionQueue = null;
  profileSyncQueue = null;
  cloudflarePollingQueue = null;
  hubspotPollingQueue = null;
  figmaPollingQueue = null;
};

/**
 * Get queue metrics
 */
export const getQueueMetrics = async (queueName: string): Promise<Record<string, number>> => {
  const queueMap: Record<string, () => Queue> = {
    [QUEUE_NAMES.SHOPIFY_WEBHOOKS]: getShopifyWebhooksQueue,
    [QUEUE_NAMES.SLACK_WEBHOOKS]: getSlackWebhooksQueue,
    [QUEUE_NAMES.GMAIL_WEBHOOKS]: getGmailWebhooksQueue,
    [QUEUE_NAMES.OUTLOOK_WEBHOOKS]: getOutlookWebhooksQueue,
    [QUEUE_NAMES.META_WEBHOOKS]: getMetaWebhooksQueue,
    [QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY]: getPersistenceQueue,
    [QUEUE_NAMES.DATA_INGESTION]: getDataIngestionQueue,
    [QUEUE_NAMES.OPPORTUNITY_EVALUATION]: getOpportunityQueue,
    [QUEUE_NAMES.ORCHESTRATOR_BATCH]: getOrchestratorQueue,
    [QUEUE_NAMES.WORKFLOW_EXECUTION]: getWorkflowExecutionQueue,
    [QUEUE_NAMES.PROFILE_SYNC]: getProfileSyncQueue,
    [QUEUE_NAMES.CLOUDFLARE_POLLING]: getCloudflarePollingQueue,
    [QUEUE_NAMES.HUBSPOT_POLLING]: getHubSpotPollingQueue,
    [QUEUE_NAMES.FIGMA_POLLING]: getFigmaPollingQueue,
  };

  const getter = queueMap[queueName];
  if (!getter) throw new Error(`Unknown queue: ${queueName}`);
  const queue = getter();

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
  const queueMap: Record<string, () => Queue> = {
    [QUEUE_NAMES.DATA_INGESTION]: getDataIngestionQueue,
    [QUEUE_NAMES.OPPORTUNITY_EVALUATION]: getOpportunityQueue,
    [QUEUE_NAMES.ORCHESTRATOR_BATCH]: getOrchestratorQueue,
    [QUEUE_NAMES.WORKFLOW_EXECUTION]: getWorkflowExecutionQueue,
    [QUEUE_NAMES.PROFILE_SYNC]: getProfileSyncQueue,
    [QUEUE_NAMES.SHOPIFY_WEBHOOKS]: getShopifyWebhooksQueue,
    [QUEUE_NAMES.SLACK_WEBHOOKS]: getSlackWebhooksQueue,
    [QUEUE_NAMES.GMAIL_WEBHOOKS]: getGmailWebhooksQueue,
    [QUEUE_NAMES.OUTLOOK_WEBHOOKS]: getOutlookWebhooksQueue,
    [QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY]: getPersistenceQueue,
    [QUEUE_NAMES.CLOUDFLARE_POLLING]: getCloudflarePollingQueue,
    [QUEUE_NAMES.HUBSPOT_POLLING]: getHubSpotPollingQueue,
    [QUEUE_NAMES.FIGMA_POLLING]: getFigmaPollingQueue,
  };

  const getter = queueMap[queueName];
  if (!getter) throw new Error(`Unknown queue: ${queueName}`);
  await getter().pause();
  queueLogger.info({ queue: queueName }, 'Queue paused');
};

/**
 * Resume a queue
 */
export const resumeQueue = async (queueName: string): Promise<void> => {
  const queueMap: Record<string, () => Queue> = {
    [QUEUE_NAMES.DATA_INGESTION]: getDataIngestionQueue,
    [QUEUE_NAMES.OPPORTUNITY_EVALUATION]: getOpportunityQueue,
    [QUEUE_NAMES.ORCHESTRATOR_BATCH]: getOrchestratorQueue,
    [QUEUE_NAMES.WORKFLOW_EXECUTION]: getWorkflowExecutionQueue,
    [QUEUE_NAMES.PROFILE_SYNC]: getProfileSyncQueue,
    [QUEUE_NAMES.SHOPIFY_WEBHOOKS]: getShopifyWebhooksQueue,
    [QUEUE_NAMES.SLACK_WEBHOOKS]: getSlackWebhooksQueue,
    [QUEUE_NAMES.GMAIL_WEBHOOKS]: getGmailWebhooksQueue,
    [QUEUE_NAMES.OUTLOOK_WEBHOOKS]: getOutlookWebhooksQueue,
    [QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY]: getPersistenceQueue,
    [QUEUE_NAMES.CLOUDFLARE_POLLING]: getCloudflarePollingQueue,
    [QUEUE_NAMES.HUBSPOT_POLLING]: getHubSpotPollingQueue,
    [QUEUE_NAMES.FIGMA_POLLING]: getFigmaPollingQueue,
  };

  const getter = queueMap[queueName];
  if (!getter) throw new Error(`Unknown queue: ${queueName}`);
  await getter().resume();
  queueLogger.info({ queue: queueName }, 'Queue resumed');
};

/**
 * Clean old jobs from a queue
 */
export const cleanQueue = async (
  queueName: string,
  grace: number = 24 * 3600 * 1000 
): Promise<void> => {
  const queueMap: Record<string, () => Queue> = {
    [QUEUE_NAMES.DATA_INGESTION]: getDataIngestionQueue,
    [QUEUE_NAMES.OPPORTUNITY_EVALUATION]: getOpportunityQueue,
    [QUEUE_NAMES.ORCHESTRATOR_BATCH]: getOrchestratorQueue,
    [QUEUE_NAMES.WORKFLOW_EXECUTION]: getWorkflowExecutionQueue,
    [QUEUE_NAMES.PROFILE_SYNC]: getProfileSyncQueue,
    [QUEUE_NAMES.SHOPIFY_WEBHOOKS]: getShopifyWebhooksQueue,
    [QUEUE_NAMES.SLACK_WEBHOOKS]: getSlackWebhooksQueue,
    [QUEUE_NAMES.GMAIL_WEBHOOKS]: getGmailWebhooksQueue,
    [QUEUE_NAMES.OUTLOOK_WEBHOOKS]: getOutlookWebhooksQueue,
    [QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY]: getPersistenceQueue,
    [QUEUE_NAMES.CLOUDFLARE_POLLING]: getCloudflarePollingQueue,
    [QUEUE_NAMES.HUBSPOT_POLLING]: getHubSpotPollingQueue,
    [QUEUE_NAMES.FIGMA_POLLING]: getFigmaPollingQueue,
  };

  const getter = queueMap[queueName];
  if (!getter) throw new Error(`Unknown queue: ${queueName}`);
  const queue = getter();

  await Promise.all([
    queue.clean(grace, 100, 'completed'),
    queue.clean(grace * 7, 100, 'failed'), 
  ]);

  queueLogger.info({ queue: queueName, grace }, 'Queue cleaned');
};

// ============================================
// HELPER: Schedule periodic pattern discovery
// ============================================

export async function schedulePeriodicPatternDiscovery(
  userId: string, 
  intervalHours: number = 6
): Promise<void> {
  const queue = getOrchestratorQueue();
  
  await queue.add(
    'scheduled-analysis',
    { 
      userId, 
      triggerType: 'scheduled' 
    },
    {
      jobId: `scheduled-${userId}`,
      repeat: {
        every: intervalHours * 60 * 60 * 1000,
      },
    }
  );
  
  queueLogger.info({ userId, intervalHours }, 'Scheduled periodic pattern discovery');
}

export async function triggerPatternDiscovery(userId: string): Promise<string> {
  const queue = getOrchestratorQueue();
  
  const job = await queue.add(
    'manual-analysis',
    { 
      userId, 
      triggerType: 'manual' 
    },
    {
      jobId: `manual-${userId}-${Date.now()}`,
    }
  );
  
  queueLogger.info({ userId, jobId: job.id }, 'Manual pattern discovery triggered');
  
  return job.id || 'unknown';
}

// Graceful shutdown logic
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