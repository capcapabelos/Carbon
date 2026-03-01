/**
 * BullMQ Queue Definitions
 * v4.0 - Ciro Workers: Added CIRO_CONSCIOUSNESS, CIRO_ACTIONS, CIRO_INTENT queues
 * v3.0 - Neo4j Sync: Replaced Brain/NodeWorker/DataNodeWorker with NEO4J_SYNC queue
 * v2.7 - Networker: Added NETWORKER queue (per-object-type net generation)
 * v2.6 - Position Tracking: Added POSITION_INGESTION queue (real-time tracking pipeline)
 * v2.5 - Object Population: Added OBJECT_POPULATION queue (instance extraction)
 * v2.4 - Entity Extraction: Added ENTITY_EXTRACTION queue
 * v2.3 - Cortex Pipeline: Added PIPELINE_PROCESSING queue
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
  /** @deprecated Use DATA_INGESTION */
  OPPORTUNITY_EVALUATION: 'opportunity-evaluation',
  ORCHESTRATOR_BATCH: 'orchestrator-batch',
  WORKFLOW_EXECUTION: 'workflow-execution',
  PROFILE_SYNC: 'profile-sync',

  // ☁️ CLOUD API SERVICES (v2.1)
  CLOUDFLARE_POLLING: 'cloudflare-polling',
  HUBSPOT_POLLING: 'hubspot-polling',
  FIGMA_POLLING: 'figma-polling',

  // 📝 OAUTH CONTENT SERVICES (v2.2)
  NOTION_POLLING: 'notion-polling',
  DRIVE_POLLING: 'drive-polling',

  // 🧠 CORTEX PIPELINE (v2.3)
  PIPELINE_PROCESSING: 'pipeline-processing',

  // 🔬 ENTITY EXTRACTION (v2.4)
  ENTITY_EXTRACTION: 'entity-extraction',

  // 🏭 OBJECT POPULATION (v2.5)
  OBJECT_POPULATION: 'object-population',

  // 📡 POSITION TRACKING (v2.6) // no borrar
  // POSITION_INGESTION: 'position-ingestion', // no borrar

  // 🕸️ NETWORKER (v2.7) — Per-object-type neural understanding
  NETWORKER: 'networker',

  // 🔵 NEO4J SYNC (v3.0) — Net → Neo4j Aura graph materialization
  NEO4J_SYNC: 'neo4j-sync',

  // 🧬 DIGITAL TWIN (v3.1) — Neural graph architect (Neo4j native)
  DIGITAL_TWIN: 'digital-twin',

  // 🧠 CIRO CONSCIOUSNESS (v4.0) — Ciro's thinking heartbeat
  CIRO_CONSCIOUSNESS: 'ciro-consciousness',

  // ⚡ CIRO ACTIONS (v4.0) — Background workspace action execution
  CIRO_ACTIONS: 'ciro-actions',

  // 🧬 CIRO INTENT (v4.0) — Intent signal processing and evolution
  CIRO_INTENT: 'ciro-intent',
} as const;

export enum JobPriority {
  CRITICAL = 1,
  HIGH = 2,
  NORMAL = 3,
  LOW = 4,
}

const getBaseQueueConfig = (queueName: string): QueueOptions => ({
  connection: getRedisConnection(),
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: { age: 24 * 3600, count: 1000 },
    removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
  },
  prefix: 'bull',
});

const profileSyncQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 10000 }, priority: JobPriority.NORMAL },
};

const dataIngestionQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 5000 } },
};

/** @deprecated */
const opportunityQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.OPPORTUNITY_EVALUATION),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.OPPORTUNITY_EVALUATION).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.HIGH },
};

const orchestratorBatchQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.ORCHESTRATOR_BATCH),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.ORCHESTRATOR_BATCH).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.CRITICAL, removeOnComplete: true },
};

const workflowExecutionQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.HIGH },
};

const shopifyQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.SHOPIFY_WEBHOOKS).defaultJobOptions, attempts: 5, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.HIGH },
};

const slackQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.SLACK_WEBHOOKS),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.SLACK_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 1500 }, priority: JobPriority.NORMAL },
};

const gmailQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.GMAIL_WEBHOOKS),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.GMAIL_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL },
};

const outlookQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL },
};

const metaQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.META_WEBHOOKS),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.META_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL },
};

const persistenceQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.LOW },
};

const cloudApiQueueConfig = (queueName: string): QueueOptions => ({
  ...getBaseQueueConfig(queueName),
  defaultJobOptions: { ...getBaseQueueConfig(queueName).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 500 }, removeOnFail: { age: 3 * 24 * 3600, count: 200 } },
});

const pipelineQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.PIPELINE_PROCESSING),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PIPELINE_PROCESSING).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 10000 }, priority: JobPriority.HIGH, removeOnComplete: { age: 3600, count: 500 }, removeOnFail: { age: 86400, count: 1000 } },
};

const entityExtractionQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.ENTITY_EXTRACTION),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.ENTITY_EXTRACTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 15000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 7200, count: 200 }, removeOnFail: { age: 86400, count: 500 } },
};

const objectPopulationQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.OBJECT_POPULATION),
  defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.OBJECT_POPULATION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 15000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 7200, count: 200 }, removeOnFail: { age: 86400, count: 500 } },
};

// 📡 Position ingestion: HIGH throughput, fast retry, aggressive cleanup // no borrar
// const positionIngestionQueueConfig: QueueOptions = { // no borrar
//   ...getBaseQueueConfig(QUEUE_NAMES.POSITION_INGESTION), // no borrar
//   defaultJobOptions: { // no borrar
//     ...getBaseQueueConfig(QUEUE_NAMES.POSITION_INGESTION).defaultJobOptions, // no borrar
//     attempts: 2, // no borrar
//     backoff: { type: 'exponential', delay: 500 }, // no borrar
//     priority: JobPriority.HIGH, // no borrar
//     removeOnComplete: { age: 1800, count: 10000 }, // no borrar
//     removeOnFail: { age: 3600, count: 2000 }, // no borrar
//   }, // no borrar
// }; // no borrar

const networkerQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.NETWORKER),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.NETWORKER).defaultJobOptions,
    attempts: 2,
    backoff: { type: 'exponential', delay: 20000 },
    priority: JobPriority.NORMAL,
    removeOnComplete: { age: 3600, count: 100 },
    removeOnFail: { age: 86400, count: 200 },
  },
};

const neo4jSyncQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.NEO4J_SYNC),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.NEO4J_SYNC).defaultJobOptions,
    attempts: 3,
    backoff: { type: 'exponential', delay: 30000 },
    priority: JobPriority.LOW,
    removeOnComplete: { age: 3600, count: 50 },
    removeOnFail: { age: 86400, count: 100 },
  },
};

const digitalTwinQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.DIGITAL_TWIN),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.DIGITAL_TWIN).defaultJobOptions,
    attempts: 2,
    backoff: { type: 'exponential', delay: 30000 },
    priority: JobPriority.LOW,
    removeOnComplete: { age: 3600, count: 50 },
    removeOnFail: { age: 86400, count: 100 },
  },
};

// 🧠 Ciro Consciousness: best-effort, no retries, fast cleanup
const ciroConsciousnessQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.CIRO_CONSCIOUSNESS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.CIRO_CONSCIOUSNESS).defaultJobOptions,
    attempts: 1,
    priority: JobPriority.LOW,
    removeOnComplete: { age: 1800, count: 50 },
    removeOnFail: { age: 86400, count: 100 },
  },
};

// ⚡ Ciro Actions: user-facing, fast retry, moderate retention
const ciroActionsQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.CIRO_ACTIONS),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.CIRO_ACTIONS).defaultJobOptions,
    attempts: 2,
    backoff: { type: 'exponential', delay: 5000 },
    priority: JobPriority.HIGH,
    removeOnComplete: { age: 3600, count: 200 },
    removeOnFail: { age: 86400, count: 500 },
  },
};

// 🧬 Ciro Intent: ordered processing, gentle retry
const ciroIntentQueueConfig: QueueOptions = {
  ...getBaseQueueConfig(QUEUE_NAMES.CIRO_INTENT),
  defaultJobOptions: {
    ...getBaseQueueConfig(QUEUE_NAMES.CIRO_INTENT).defaultJobOptions,
    attempts: 2,
    backoff: { type: 'fixed', delay: 2000 },
    priority: JobPriority.LOW,
    removeOnComplete: { age: 1800, count: 100 },
    removeOnFail: { age: 86400, count: 200 },
  },
};

// ============================================================================
// QUEUE SINGLETONS
// ============================================================================

let shopifyWebhooksQueue: Queue | null = null;
let slackWebhooksQueue: Queue | null = null;
let gmailWebhooksQueue: Queue | null = null;
let outlookWebhooksQueue: Queue | null = null;
let metaWebhooksQueue: Queue | null = null;
let persistenceQueue: Queue | null = null;
let dataIngestionQueue: Queue | null = null;
let opportunityQueue: Queue | null = null;
let orchestratorBatchQueue: Queue | null = null;
let workflowExecutionQueue: Queue | null = null;
let profileSyncQueue: Queue | null = null;
let cloudflarePollingQueue: Queue | null = null;
let hubspotPollingQueue: Queue | null = null;
let figmaPollingQueue: Queue | null = null;
let notionPollingQueue: Queue | null = null;
let drivePollingQueue: Queue | null = null;
let pipelineProcessingQueue: Queue | null = null;
let entityExtractionQueue: Queue | null = null;
let objectPopulationQueue: Queue | null = null;
// let positionIngestionQueue: Queue | null = null; // no borrar
let networkerQueue: Queue | null = null;
let neo4jSyncQueue: Queue | null = null;
let digitalTwinQueue: Queue | null = null;
let ciroConsciousnessQueue: Queue | null = null;
let ciroActionsQueue: Queue | null = null;
let ciroIntentQueue: Queue | null = null;

// ============================================================================
// QUEUE GETTERS
// ============================================================================

export const getProfileSyncQueue = (): Queue => { if (!profileSyncQueue) { profileSyncQueue = new Queue(QUEUE_NAMES.PROFILE_SYNC, profileSyncQueueConfig); profileSyncQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue initialized'); } return profileSyncQueue; };
export const getDataIngestionQueue = (): Queue => { if (!dataIngestionQueue) { dataIngestionQueue = new Queue(QUEUE_NAMES.DATA_INGESTION, dataIngestionQueueConfig); dataIngestionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue initialized (Palantir)'); } return dataIngestionQueue; };
/** @deprecated Use getDataIngestionQueue() */
export const getOpportunityQueue = (): Queue => { queueLogger.warn({ queue: QUEUE_NAMES.OPPORTUNITY_EVALUATION }, 'DEPRECATED: Use getDataIngestionQueue()'); if (!opportunityQueue) { opportunityQueue = new Queue(QUEUE_NAMES.OPPORTUNITY_EVALUATION, opportunityQueueConfig); opportunityQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.OPPORTUNITY_EVALUATION }, 'Queue error')); } return opportunityQueue; };
export const getOrchestratorQueue = (): Queue => { if (!orchestratorBatchQueue) { orchestratorBatchQueue = new Queue(QUEUE_NAMES.ORCHESTRATOR_BATCH, orchestratorBatchQueueConfig); orchestratorBatchQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.ORCHESTRATOR_BATCH }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.ORCHESTRATOR_BATCH }, 'Queue initialized'); } return orchestratorBatchQueue; };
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

export const getPipelineProcessingQueue = (): Queue => {
  if (!pipelineProcessingQueue) { pipelineProcessingQueue = new Queue(QUEUE_NAMES.PIPELINE_PROCESSING, pipelineQueueConfig); pipelineProcessingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.PIPELINE_PROCESSING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.PIPELINE_PROCESSING }, 'Queue initialized (Cortex)'); }
  return pipelineProcessingQueue;
};

export const getEntityExtractionQueue = (): Queue => {
  if (!entityExtractionQueue) { entityExtractionQueue = new Queue(QUEUE_NAMES.ENTITY_EXTRACTION, entityExtractionQueueConfig); entityExtractionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.ENTITY_EXTRACTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.ENTITY_EXTRACTION }, 'Queue initialized (Entity Extraction)'); }
  return entityExtractionQueue;
};

export const getObjectPopulationQueue = (): Queue => {
  if (!objectPopulationQueue) { objectPopulationQueue = new Queue(QUEUE_NAMES.OBJECT_POPULATION, objectPopulationQueueConfig); objectPopulationQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.OBJECT_POPULATION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.OBJECT_POPULATION }, 'Queue initialized (Object Population)'); }
  return objectPopulationQueue;
};

// export const getPositionIngestionQueue = (): Queue => { // no borrar
//   if (!positionIngestionQueue) { positionIngestionQueue = new Queue(QUEUE_NAMES.POSITION_INGESTION, positionIngestionQueueConfig); positionIngestionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.POSITION_INGESTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.POSITION_INGESTION }, 'Queue initialized (Position Tracking)'); } // no borrar
//   return positionIngestionQueue; // no borrar
// }; // no borrar

export const getNetworkerQueue = (): Queue => {
  if (!networkerQueue) { networkerQueue = new Queue(QUEUE_NAMES.NETWORKER, networkerQueueConfig); networkerQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.NETWORKER }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.NETWORKER }, 'Queue initialized (Networker — per-type neural net)'); }
  return networkerQueue;
};

export const getNeo4jSyncQueue = (): Queue => {
  if (!neo4jSyncQueue) { neo4jSyncQueue = new Queue(QUEUE_NAMES.NEO4J_SYNC, neo4jSyncQueueConfig); neo4jSyncQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.NEO4J_SYNC }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.NEO4J_SYNC }, 'Queue initialized (Neo4j Sync — graph materialization)'); }
  return neo4jSyncQueue;
};

export const getDigitalTwinQueue = (): Queue => {
  if (!digitalTwinQueue) { digitalTwinQueue = new Queue(QUEUE_NAMES.DIGITAL_TWIN, digitalTwinQueueConfig); digitalTwinQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.DIGITAL_TWIN }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.DIGITAL_TWIN }, 'Queue initialized (Digital Twin — neural graph architect)'); }
  return digitalTwinQueue;
};

export const getCiroConsciousnessQueue = (): Queue => {
  if (!ciroConsciousnessQueue) { ciroConsciousnessQueue = new Queue(QUEUE_NAMES.CIRO_CONSCIOUSNESS, ciroConsciousnessQueueConfig); ciroConsciousnessQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CIRO_CONSCIOUSNESS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CIRO_CONSCIOUSNESS }, 'Queue initialized (Ciro Consciousness)'); }
  return ciroConsciousnessQueue;
};

export const getCiroActionsQueue = (): Queue => {
  if (!ciroActionsQueue) { ciroActionsQueue = new Queue(QUEUE_NAMES.CIRO_ACTIONS, ciroActionsQueueConfig); ciroActionsQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CIRO_ACTIONS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CIRO_ACTIONS }, 'Queue initialized (Ciro Actions)'); }
  return ciroActionsQueue;
};

export const getCiroIntentQueue = (): Queue => {
  if (!ciroIntentQueue) { ciroIntentQueue = new Queue(QUEUE_NAMES.CIRO_INTENT, ciroIntentQueueConfig); ciroIntentQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CIRO_INTENT }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CIRO_INTENT }, 'Queue initialized (Ciro Intent)'); }
  return ciroIntentQueue;
};

// ============================================================================
// AGGREGATE
// ============================================================================

export const getAllQueues = (): Queue[] => [
  getShopifyWebhooksQueue(), getSlackWebhooksQueue(), getGmailWebhooksQueue(),
  getOutlookWebhooksQueue(), getMetaWebhooksQueue(), getPersistenceQueue(),
  getDataIngestionQueue(), getOrchestratorQueue(), getWorkflowExecutionQueue(),
  getProfileSyncQueue(), getCloudflarePollingQueue(), getHubSpotPollingQueue(),
  getFigmaPollingQueue(), getNotionPollingQueue(), getDrivePollingQueue(),
  getPipelineProcessingQueue(), getEntityExtractionQueue(), getObjectPopulationQueue(),
  // getPositionIngestionQueue(), // no borrar
  getNetworkerQueue(), getNeo4jSyncQueue(), getDigitalTwinQueue(),
  getCiroConsciousnessQueue(), getCiroActionsQueue(), getCiroIntentQueue(),
];

export const closeAllQueues = async (): Promise<void> => {
  const queues = [
    shopifyWebhooksQueue, slackWebhooksQueue, gmailWebhooksQueue,
    outlookWebhooksQueue, metaWebhooksQueue, persistenceQueue,
    dataIngestionQueue, opportunityQueue, orchestratorBatchQueue,
    workflowExecutionQueue, profileSyncQueue, cloudflarePollingQueue,
    hubspotPollingQueue, figmaPollingQueue, notionPollingQueue, drivePollingQueue,
    pipelineProcessingQueue, entityExtractionQueue, objectPopulationQueue,
    // positionIngestionQueue, // no borrar
    networkerQueue, neo4jSyncQueue, digitalTwinQueue,
    ciroConsciousnessQueue, ciroActionsQueue, ciroIntentQueue,
  ].filter((q): q is Queue => q !== null);

  queueLogger.info({ count: queues.length }, 'Closing queues...');
  await Promise.all(queues.map(async (queue) => {
    try { await queue.close(); queueLogger.info({ queue: queue.name }, 'Queue closed'); }
    catch (error) { queueLogger.error({ error, queue: queue.name }, 'Error closing queue'); }
  }));

  shopifyWebhooksQueue = null; slackWebhooksQueue = null; gmailWebhooksQueue = null;
  outlookWebhooksQueue = null; metaWebhooksQueue = null; persistenceQueue = null;
  dataIngestionQueue = null; opportunityQueue = null; orchestratorBatchQueue = null;
  workflowExecutionQueue = null; profileSyncQueue = null; cloudflarePollingQueue = null;
  hubspotPollingQueue = null; figmaPollingQueue = null; notionPollingQueue = null;
  drivePollingQueue = null; pipelineProcessingQueue = null; entityExtractionQueue = null;
  objectPopulationQueue = null;
  // positionIngestionQueue = null; // no borrar
  networkerQueue = null; neo4jSyncQueue = null; digitalTwinQueue = null;
  ciroConsciousnessQueue = null; ciroActionsQueue = null; ciroIntentQueue = null;
};

const getQueueMap = (): Record<string, () => Queue> => ({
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
  [QUEUE_NAMES.NOTION_POLLING]: getNotionPollingQueue,
  [QUEUE_NAMES.DRIVE_POLLING]: getDrivePollingQueue,
  [QUEUE_NAMES.PIPELINE_PROCESSING]: getPipelineProcessingQueue,
  [QUEUE_NAMES.ENTITY_EXTRACTION]: getEntityExtractionQueue,
  [QUEUE_NAMES.OBJECT_POPULATION]: getObjectPopulationQueue,
  // [QUEUE_NAMES.POSITION_INGESTION]: getPositionIngestionQueue, // no borrar
  [QUEUE_NAMES.NETWORKER]: getNetworkerQueue,
  [QUEUE_NAMES.NEO4J_SYNC]: getNeo4jSyncQueue,
  [QUEUE_NAMES.DIGITAL_TWIN]: getDigitalTwinQueue,
  [QUEUE_NAMES.CIRO_CONSCIOUSNESS]: getCiroConsciousnessQueue,
  [QUEUE_NAMES.CIRO_ACTIONS]: getCiroActionsQueue,
  [QUEUE_NAMES.CIRO_INTENT]: getCiroIntentQueue,
});

export const getQueueMetrics = async (queueName: string): Promise<Record<string, number>> => {
  const getter = getQueueMap()[queueName];
  if (!getter) throw new Error(`Unknown queue: ${queueName}`);
  const queue = getter();
  const [waiting, active, completed, failed, delayed] = await Promise.all([
    queue.getWaitingCount(), queue.getActiveCount(), queue.getCompletedCount(),
    queue.getFailedCount(), queue.getDelayedCount(),
  ]);
  return { waiting, active, completed, failed, delayed, total: waiting + active + completed + failed + delayed };
};

export const pauseQueue = async (queueName: string): Promise<void> => { const g = getQueueMap()[queueName]; if (!g) throw new Error(`Unknown queue: ${queueName}`); await g().pause(); queueLogger.info({ queue: queueName }, 'Queue paused'); };
export const resumeQueue = async (queueName: string): Promise<void> => { const g = getQueueMap()[queueName]; if (!g) throw new Error(`Unknown queue: ${queueName}`); await g().resume(); queueLogger.info({ queue: queueName }, 'Queue resumed'); };
export const cleanQueue = async (queueName: string, grace: number = 24 * 3600 * 1000): Promise<void> => { const g = getQueueMap()[queueName]; if (!g) throw new Error(`Unknown queue: ${queueName}`); const q = g(); await Promise.all([q.clean(grace, 100, 'completed'), q.clean(grace * 7, 100, 'failed')]); queueLogger.info({ queue: queueName, grace }, 'Queue cleaned'); };

export async function schedulePeriodicPatternDiscovery(userId: string, intervalHours: number = 6): Promise<void> {
  const queue = getOrchestratorQueue();
  await queue.add('scheduled-analysis', { userId, triggerType: 'scheduled' }, { jobId: `scheduled-${userId}`, repeat: { every: intervalHours * 60 * 60 * 1000 } });
  queueLogger.info({ userId, intervalHours }, 'Scheduled periodic pattern discovery');
}

export async function triggerPatternDiscovery(userId: string): Promise<string> {
  const queue = getOrchestratorQueue();
  const job = await queue.add('manual-analysis', { userId, triggerType: 'manual' }, { jobId: `manual-${userId}-${Date.now()}` });
  queueLogger.info({ userId, jobId: job.id }, 'Manual pattern discovery triggered');
  return job.id || 'unknown';
}

if (typeof process !== 'undefined') {
  process.on('SIGTERM', async () => { queueLogger.info('SIGTERM received, closing queues...'); await closeAllQueues(); });
  process.on('SIGINT', async () => { queueLogger.info('SIGINT received, closing queues...'); await closeAllQueues(); });
}