/**
 * BullMQ Queue Definitions
 * v7.0 - Studio: Added STUDIO_TRAINING_STATUS queue (fine-tuning job monitor)
 * v6.0 - Studio: Added STUDIO_DIGEST, STUDIO_TRAINING_PAIRS queues
 * v3.0 - Neo4j Sync: Replaced Brain/NodeWorker/DataNodeWorker with NEO4J_SYNC queue
 * v2.7 - Networker: Added NETWORKER queue
 * v2.6 - Position Tracking: Added POSITION_INGESTION queue
 * v2.5 - Object Population: Added OBJECT_POPULATION queue
 * v2.4 - Entity Extraction: Added ENTITY_EXTRACTION queue
 * v2.2 - OAuth Content Services: Added NOTION_POLLING, DRIVE_POLLING queues
 * v2.1 - Cloud API Edition: Added CLOUDFLARE, HUBSPOT, FIGMA
 * v2.0 - Palantir Edition: Added DATA_INGESTION
 */

import { Queue, QueueOptions } from 'bullmq';
import { getRedisConnection } from './redis';
import { queueLogger } from '@/lib/logger';

export const QUEUE_NAMES = {
  SHOPIFY_WEBHOOKS: 'shopify-webhooks',
  SLACK_WEBHOOKS: 'slack-webhooks',
  GMAIL_WEBHOOKS: 'gmail-webhooks',
  OUTLOOK_WEBHOOKS: 'outlook-webhooks',
  META_WEBHOOKS: 'meta-webhooks',
  PERSISTENCE_LOW_PRIORITY: 'persistence-low-priority',
  DATA_INGESTION: 'data-ingestion',
  WORKFLOW_EXECUTION: 'workflow-execution',
  PROFILE_SYNC: 'profile-sync',
  CLOUDFLARE_POLLING: 'cloudflare-polling',
  HUBSPOT_POLLING: 'hubspot-polling',
  FIGMA_POLLING: 'figma-polling',
  NOTION_POLLING: 'notion-polling',
  DRIVE_POLLING: 'drive-polling',
  ENTITY_EXTRACTION: 'entity-extraction',
  OBJECT_POPULATION: 'object-population',
  // POSITION_INGESTION: 'position-ingestion', // no borrar
  NETWORKER: 'networker',
  NEO4J_SYNC: 'neo4j-sync',
  DIGITAL_TWIN: 'digital-twin',
  STUDIO_DIGEST: 'studio-digest',
  STUDIO_TRAINING_PAIRS: 'studio-training-pairs',
  STUDIO_TRAINING_STATUS: 'studio-training-status',
  CANVAS_WORKFLOW_EXECUTION: 'canvas-workflow-execution',
} as const;

export enum JobPriority { CRITICAL = 1, HIGH = 2, NORMAL = 3, LOW = 4 }

const getBaseQueueConfig = (queueName: string): QueueOptions => ({ connection: getRedisConnection(), defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: { age: 24 * 3600, count: 1000 }, removeOnFail: { age: 7 * 24 * 3600, count: 5000 } }, prefix: 'bull' });
const profileSyncQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 10000 }, priority: JobPriority.NORMAL } };
const dataIngestionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 5000 } } };
const workflowExecutionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.HIGH } };
const shopifyQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS).defaultJobOptions, attempts: 5, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.HIGH } };
const slackQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.SLACK_WEBHOOKS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.SLACK_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 1500 }, priority: JobPriority.NORMAL } };
const gmailQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.GMAIL_WEBHOOKS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.GMAIL_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL } };
const outlookQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL } };
const metaQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.META_WEBHOOKS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.META_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL } };
const persistenceQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.LOW } };
const cloudApiQueueConfig = (queueName: string): QueueOptions => ({ ...getBaseQueueConfig(queueName), defaultJobOptions: { ...getBaseQueueConfig(queueName).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 500 }, removeOnFail: { age: 3 * 24 * 3600, count: 200 } } });
const entityExtractionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.ENTITY_EXTRACTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.ENTITY_EXTRACTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 15000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 7200, count: 200 }, removeOnFail: { age: 86400, count: 500 } } };
const objectPopulationQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.OBJECT_POPULATION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.OBJECT_POPULATION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 15000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 7200, count: 200 }, removeOnFail: { age: 86400, count: 500 } } };
// const positionIngestionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.POSITION_INGESTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.POSITION_INGESTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 500 }, priority: JobPriority.HIGH, removeOnComplete: { age: 1800, count: 10000 }, removeOnFail: { age: 3600, count: 2000 } } }; // no borrar
const networkerQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.NETWORKER), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.NETWORKER).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 20000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 3600, count: 100 }, removeOnFail: { age: 86400, count: 200 } } };
const neo4jSyncQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.NEO4J_SYNC), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.NEO4J_SYNC).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 30000 }, priority: JobPriority.LOW, removeOnComplete: { age: 3600, count: 50 }, removeOnFail: { age: 86400, count: 100 } } };
const digitalTwinQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.DIGITAL_TWIN), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.DIGITAL_TWIN).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 30000 }, priority: JobPriority.LOW, removeOnComplete: { age: 3600, count: 50 }, removeOnFail: { age: 86400, count: 100 } } };
const studioDigestQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_DIGEST), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_DIGEST).defaultJobOptions, attempts: 2, backoff: { type: 'fixed', delay: 2000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 600, count: 200 }, removeOnFail: { age: 300, count: 100 } } };
const studioTrainingPairsQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_PAIRS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_PAIRS).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 3600, count: 100 }, removeOnFail: { age: 1800, count: 50 } } };
const canvasWorkflowExecutionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.HIGH, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 1000 } } };
const studioTrainingStatusQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_STATUS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_STATUS).defaultJobOptions, attempts: 1, backoff: { type: 'fixed', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 300, count: 50 }, removeOnFail: { age: 600, count: 50 } } };

// QUEUE SINGLETONS
let shopifyWebhooksQueue: Queue | null = null; let slackWebhooksQueue: Queue | null = null; let gmailWebhooksQueue: Queue | null = null; let outlookWebhooksQueue: Queue | null = null; let metaWebhooksQueue: Queue | null = null; let persistenceQueue: Queue | null = null; let dataIngestionQueue: Queue | null = null; let workflowExecutionQueue: Queue | null = null; let profileSyncQueue: Queue | null = null; let cloudflarePollingQueue: Queue | null = null; let hubspotPollingQueue: Queue | null = null; let figmaPollingQueue: Queue | null = null; let notionPollingQueue: Queue | null = null; let drivePollingQueue: Queue | null = null; let entityExtractionQueue: Queue | null = null; let objectPopulationQueue: Queue | null = null;
// let positionIngestionQueue: Queue | null = null; // no borrar
let networkerQueue: Queue | null = null; let neo4jSyncQueue: Queue | null = null; let digitalTwinQueue: Queue | null = null; let studioDigestQueue: Queue | null = null; let studioTrainingPairsQueue: Queue | null = null; let studioTrainingStatusQueue: Queue | null = null; let canvasWorkflowExecutionQueue: Queue | null = null;

// QUEUE GETTERS
export const getProfileSyncQueue = (): Queue => { if (!profileSyncQueue) { profileSyncQueue = new Queue(QUEUE_NAMES.PROFILE_SYNC, profileSyncQueueConfig); profileSyncQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue initialized'); } return profileSyncQueue; };
export const getDataIngestionQueue = (): Queue => { if (!dataIngestionQueue) { dataIngestionQueue = new Queue(QUEUE_NAMES.DATA_INGESTION, dataIngestionQueueConfig); dataIngestionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue initialized (Palantir)'); } return dataIngestionQueue; };
export const getWorkflowExecutionQueue = (): Queue => { if (!workflowExecutionQueue) { workflowExecutionQueue = new Queue(QUEUE_NAMES.WORKFLOW_EXECUTION, workflowExecutionQueueConfig); workflowExecutionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.WORKFLOW_EXECUTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.WORKFLOW_EXECUTION }, 'Queue initialized'); } return workflowExecutionQueue; };
export const getShopifyWebhooksQueue = (): Queue => { if (!shopifyWebhooksQueue) { shopifyWebhooksQueue = new Queue(QUEUE_NAMES.SHOPIFY_WEBHOOKS, shopifyQueueConfig); shopifyWebhooksQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS }, 'Queue initialized'); } return shopifyWebhooksQueue; };
export const getSlackWebhooksQueue = (): Queue => { if (!slackWebhooksQueue) { slackWebhooksQueue = new Queue(QUEUE_NAMES.SLACK_WEBHOOKS, slackQueueConfig); slackWebhooksQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.SLACK_WEBHOOKS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.SLACK_WEBHOOKS }, 'Queue initialized'); } return slackWebhooksQueue; };
export const getGmailWebhooksQueue = (): Queue => { if (!gmailWebhooksQueue) { gmailWebhooksQueue = new Queue(QUEUE_NAMES.GMAIL_WEBHOOKS, gmailQueueConfig); gmailWebhooksQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.GMAIL_WEBHOOKS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.GMAIL_WEBHOOKS }, 'Queue initialized'); } return gmailWebhooksQueue; };
export const getOutlookWebhooksQueue = (): Queue => { if (!outlookWebhooksQueue) { outlookWebhooksQueue = new Queue(QUEUE_NAMES.OUTLOOK_WEBHOOKS, outlookQueueConfig); outlookWebhooksQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS }, 'Queue initialized'); } return outlookWebhooksQueue; };
export const getMetaWebhooksQueue = (): Queue => { if (!metaWebhooksQueue) { metaWebhooksQueue = new Queue(QUEUE_NAMES.META_WEBHOOKS, metaQueueConfig); metaWebhooksQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.META_WEBHOOKS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.META_WEBHOOKS }, 'Queue initialized'); } return metaWebhooksQueue; };
export const getPersistenceQueue = (): Queue => { if (!persistenceQueue) { persistenceQueue = new Queue(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, persistenceQueueConfig); persistenceQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY }, 'Queue initialized'); } return persistenceQueue; };
export const getCloudflarePollingQueue = (): Queue => { if (!cloudflarePollingQueue) { cloudflarePollingQueue = new Queue(QUEUE_NAMES.CLOUDFLARE_POLLING, cloudApiQueueConfig(QUEUE_NAMES.CLOUDFLARE_POLLING)); cloudflarePollingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CLOUDFLARE_POLLING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CLOUDFLARE_POLLING }, 'Queue initialized'); } return cloudflarePollingQueue; };
export const getHubSpotPollingQueue = (): Queue => { if (!hubspotPollingQueue) { hubspotPollingQueue = new Queue(QUEUE_NAMES.HUBSPOT_POLLING, cloudApiQueueConfig(QUEUE_NAMES.HUBSPOT_POLLING)); hubspotPollingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.HUBSPOT_POLLING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.HUBSPOT_POLLING }, 'Queue initialized'); } return hubspotPollingQueue; };
export const getFigmaPollingQueue = (): Queue => { if (!figmaPollingQueue) { figmaPollingQueue = new Queue(QUEUE_NAMES.FIGMA_POLLING, cloudApiQueueConfig(QUEUE_NAMES.FIGMA_POLLING)); figmaPollingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.FIGMA_POLLING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.FIGMA_POLLING }, 'Queue initialized'); } return figmaPollingQueue; };
export const getNotionPollingQueue = (): Queue => { if (!notionPollingQueue) { notionPollingQueue = new Queue(QUEUE_NAMES.NOTION_POLLING, cloudApiQueueConfig(QUEUE_NAMES.NOTION_POLLING)); notionPollingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.NOTION_POLLING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.NOTION_POLLING }, 'Queue initialized'); } return notionPollingQueue; };
export const getDrivePollingQueue = (): Queue => { if (!drivePollingQueue) { drivePollingQueue = new Queue(QUEUE_NAMES.DRIVE_POLLING, cloudApiQueueConfig(QUEUE_NAMES.DRIVE_POLLING)); drivePollingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.DRIVE_POLLING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.DRIVE_POLLING }, 'Queue initialized'); } return drivePollingQueue; };
export const getEntityExtractionQueue = (): Queue => { if (!entityExtractionQueue) { entityExtractionQueue = new Queue(QUEUE_NAMES.ENTITY_EXTRACTION, entityExtractionQueueConfig); entityExtractionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.ENTITY_EXTRACTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.ENTITY_EXTRACTION }, 'Queue initialized'); } return entityExtractionQueue; };
export const getObjectPopulationQueue = (): Queue => { if (!objectPopulationQueue) { objectPopulationQueue = new Queue(QUEUE_NAMES.OBJECT_POPULATION, objectPopulationQueueConfig); objectPopulationQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.OBJECT_POPULATION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.OBJECT_POPULATION }, 'Queue initialized'); } return objectPopulationQueue; };
// export const getPositionIngestionQueue = (): Queue => { if (!positionIngestionQueue) { positionIngestionQueue = new Queue(QUEUE_NAMES.POSITION_INGESTION, positionIngestionQueueConfig); positionIngestionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.POSITION_INGESTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.POSITION_INGESTION }, 'Queue initialized'); } return positionIngestionQueue; }; // no borrar
export const getNetworkerQueue = (): Queue => { if (!networkerQueue) { networkerQueue = new Queue(QUEUE_NAMES.NETWORKER, networkerQueueConfig); networkerQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.NETWORKER }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.NETWORKER }, 'Queue initialized (Networker)'); } return networkerQueue; };
export const getNeo4jSyncQueue = (): Queue => { if (!neo4jSyncQueue) { neo4jSyncQueue = new Queue(QUEUE_NAMES.NEO4J_SYNC, neo4jSyncQueueConfig); neo4jSyncQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.NEO4J_SYNC }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.NEO4J_SYNC }, 'Queue initialized (Neo4j Sync)'); } return neo4jSyncQueue; };
export const getDigitalTwinQueue = (): Queue => { if (!digitalTwinQueue) { digitalTwinQueue = new Queue(QUEUE_NAMES.DIGITAL_TWIN, digitalTwinQueueConfig); digitalTwinQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.DIGITAL_TWIN }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.DIGITAL_TWIN }, 'Queue initialized (Digital Twin)'); } return digitalTwinQueue; };
export const getStudioDigestQueue = (): Queue => { if (!studioDigestQueue) { studioDigestQueue = new Queue(QUEUE_NAMES.STUDIO_DIGEST, studioDigestQueueConfig); studioDigestQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.STUDIO_DIGEST }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.STUDIO_DIGEST }, 'Queue initialized (Studio Digest)'); } return studioDigestQueue; };
export const getStudioTrainingPairsQueue = (): Queue => { if (!studioTrainingPairsQueue) { studioTrainingPairsQueue = new Queue(QUEUE_NAMES.STUDIO_TRAINING_PAIRS, studioTrainingPairsQueueConfig); studioTrainingPairsQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.STUDIO_TRAINING_PAIRS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.STUDIO_TRAINING_PAIRS }, 'Queue initialized (Studio Training Pairs)'); } return studioTrainingPairsQueue; };
export const getStudioTrainingStatusQueue = (): Queue => { if (!studioTrainingStatusQueue) { studioTrainingStatusQueue = new Queue(QUEUE_NAMES.STUDIO_TRAINING_STATUS, studioTrainingStatusQueueConfig); studioTrainingStatusQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.STUDIO_TRAINING_STATUS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.STUDIO_TRAINING_STATUS }, 'Queue initialized (Studio Training Status)'); } return studioTrainingStatusQueue; };
export const getCanvasWorkflowExecutionQueue = (): Queue => { if (!canvasWorkflowExecutionQueue) { canvasWorkflowExecutionQueue = new Queue(QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION, canvasWorkflowExecutionQueueConfig); canvasWorkflowExecutionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION }, 'Queue initialized (Canvas Workflow Execution)'); } return canvasWorkflowExecutionQueue; };

// AGGREGATE
export const getAllQueues = (): Queue[] => [
  getShopifyWebhooksQueue(), getSlackWebhooksQueue(), getGmailWebhooksQueue(),
  getOutlookWebhooksQueue(), getMetaWebhooksQueue(), getPersistenceQueue(),
  getDataIngestionQueue(), getWorkflowExecutionQueue(),
  getProfileSyncQueue(), getCloudflarePollingQueue(), getHubSpotPollingQueue(),
  getFigmaPollingQueue(), getNotionPollingQueue(), getDrivePollingQueue(),
  getEntityExtractionQueue(), getObjectPopulationQueue(),
  // getPositionIngestionQueue(), // no borrar
  getNetworkerQueue(), getNeo4jSyncQueue(), getDigitalTwinQueue(),
  getStudioDigestQueue(), getStudioTrainingPairsQueue(), getStudioTrainingStatusQueue(),
  getCanvasWorkflowExecutionQueue(),
];

export const closeAllQueues = async (): Promise<void> => {
  const queues = [
    shopifyWebhooksQueue, slackWebhooksQueue, gmailWebhooksQueue,
    outlookWebhooksQueue, metaWebhooksQueue, persistenceQueue,
    dataIngestionQueue, workflowExecutionQueue,
    profileSyncQueue, cloudflarePollingQueue,
    hubspotPollingQueue, figmaPollingQueue, notionPollingQueue, drivePollingQueue,
    entityExtractionQueue, objectPopulationQueue,
    // positionIngestionQueue, // no borrar
    networkerQueue, neo4jSyncQueue, digitalTwinQueue,
    studioDigestQueue, studioTrainingPairsQueue, studioTrainingStatusQueue,
    canvasWorkflowExecutionQueue,
  ].filter((q): q is Queue => q !== null);

  queueLogger.info({ count: queues.length }, 'Closing queues...');
  await Promise.all(queues.map(async (queue) => {
    try { await queue.close(); queueLogger.info({ queue: queue.name }, 'Queue closed'); }
    catch (error) { queueLogger.error({ error, queue: queue.name }, 'Error closing queue'); }
  }));

  shopifyWebhooksQueue = null; slackWebhooksQueue = null; gmailWebhooksQueue = null;
  outlookWebhooksQueue = null; metaWebhooksQueue = null; persistenceQueue = null;
  dataIngestionQueue = null; workflowExecutionQueue = null;
  profileSyncQueue = null; cloudflarePollingQueue = null;
  hubspotPollingQueue = null; figmaPollingQueue = null; notionPollingQueue = null;
  drivePollingQueue = null; entityExtractionQueue = null;
  objectPopulationQueue = null;
  // positionIngestionQueue = null; // no borrar
  networkerQueue = null; neo4jSyncQueue = null; digitalTwinQueue = null;
  studioDigestQueue = null; studioTrainingPairsQueue = null; studioTrainingStatusQueue = null;
  canvasWorkflowExecutionQueue = null;
};

const getQueueMap = (): Record<string, () => Queue> => ({
  [QUEUE_NAMES.SHOPIFY_WEBHOOKS]: getShopifyWebhooksQueue,
  [QUEUE_NAMES.SLACK_WEBHOOKS]: getSlackWebhooksQueue,
  [QUEUE_NAMES.GMAIL_WEBHOOKS]: getGmailWebhooksQueue,
  [QUEUE_NAMES.OUTLOOK_WEBHOOKS]: getOutlookWebhooksQueue,
  [QUEUE_NAMES.META_WEBHOOKS]: getMetaWebhooksQueue,
  [QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY]: getPersistenceQueue,
  [QUEUE_NAMES.DATA_INGESTION]: getDataIngestionQueue,
  [QUEUE_NAMES.WORKFLOW_EXECUTION]: getWorkflowExecutionQueue,
  [QUEUE_NAMES.PROFILE_SYNC]: getProfileSyncQueue,
  [QUEUE_NAMES.CLOUDFLARE_POLLING]: getCloudflarePollingQueue,
  [QUEUE_NAMES.HUBSPOT_POLLING]: getHubSpotPollingQueue,
  [QUEUE_NAMES.FIGMA_POLLING]: getFigmaPollingQueue,
  [QUEUE_NAMES.NOTION_POLLING]: getNotionPollingQueue,
  [QUEUE_NAMES.DRIVE_POLLING]: getDrivePollingQueue,
  [QUEUE_NAMES.ENTITY_EXTRACTION]: getEntityExtractionQueue,
  [QUEUE_NAMES.OBJECT_POPULATION]: getObjectPopulationQueue,
  // [QUEUE_NAMES.POSITION_INGESTION]: getPositionIngestionQueue, // no borrar
  [QUEUE_NAMES.NETWORKER]: getNetworkerQueue,
  [QUEUE_NAMES.NEO4J_SYNC]: getNeo4jSyncQueue,
  [QUEUE_NAMES.DIGITAL_TWIN]: getDigitalTwinQueue,
  [QUEUE_NAMES.STUDIO_DIGEST]: getStudioDigestQueue,
  [QUEUE_NAMES.STUDIO_TRAINING_PAIRS]: getStudioTrainingPairsQueue,
  [QUEUE_NAMES.STUDIO_TRAINING_STATUS]: getStudioTrainingStatusQueue,
  [QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION]: getCanvasWorkflowExecutionQueue,
});

export const getQueueMetrics = async (queueName: string): Promise<Record<string, number>> => {
  const getter = getQueueMap()[queueName];
  if (!getter) throw new Error(`Unknown queue: ${queueName}`);
  const queue = getter();
  const [waiting, active, completed, failed, delayed] = await Promise.all([queue.getWaitingCount(), queue.getActiveCount(), queue.getCompletedCount(), queue.getFailedCount(), queue.getDelayedCount()]);
  return { waiting, active, completed, failed, delayed, total: waiting + active + completed + failed + delayed };
};

export const pauseQueue = async (queueName: string): Promise<void> => { const g = getQueueMap()[queueName]; if (!g) throw new Error(`Unknown queue: ${queueName}`); await g().pause(); queueLogger.info({ queue: queueName }, 'Queue paused'); };
export const resumeQueue = async (queueName: string): Promise<void> => { const g = getQueueMap()[queueName]; if (!g) throw new Error(`Unknown queue: ${queueName}`); await g().resume(); queueLogger.info({ queue: queueName }, 'Queue resumed'); };
export const cleanQueue = async (queueName: string, grace: number = 24 * 3600 * 1000): Promise<void> => { const g = getQueueMap()[queueName]; if (!g) throw new Error(`Unknown queue: ${queueName}`); const q = g(); await Promise.all([q.clean(grace, 100, 'completed'), q.clean(grace * 7, 100, 'failed')]); queueLogger.info({ queue: queueName, grace }, 'Queue cleaned'); };

export async function triggerPatternDiscovery(userId: string): Promise<string> {
  const queue = getDataIngestionQueue();
  const job = await queue.add('manual-analysis', { userId, triggerType: 'manual' }, { jobId: `manual-${userId}-${Date.now()}` });
  queueLogger.info({ userId, jobId: job.id }, 'Manual pattern discovery triggered');
  return job.id || 'unknown';
}

if (typeof process !== 'undefined') {
  process.on('SIGTERM', async () => { queueLogger.info('SIGTERM received, closing queues...'); await closeAllQueues(); });
  process.on('SIGINT', async () => { queueLogger.info('SIGINT received, closing queues...'); await closeAllQueues(); });
}

// ── Deprecated stubs (remove after migrating data-ingestion-worker) ──
/** @deprecated Use direct queue references instead */
export function getOrchestratorQueue(): Queue { return getDataIngestionQueue(); }
/** @deprecated */
export function getOpportunityQueue(): Queue { return getDataIngestionQueue(); }
/** @deprecated */
export function getPipelineQueue(): Queue { return getDataIngestionQueue(); }