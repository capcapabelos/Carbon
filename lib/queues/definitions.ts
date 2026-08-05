/**
 * BullMQ Queue Definitions
 * v7.0 - Studio: Added STUDIO_TRAINING_STATUS queue (fine-tuning job monitor)
 * v6.0 - Studio: Added STUDIO_DIGEST, STUDIO_TRAINING_PAIRS queues
 * v3.0 - Neo4j Sync: Replaced Brain/NodeWorker/DataNodeWorker with NEO4J_SYNC queue
 * v2.7 - Networker: Added NETWORKER queue
 * v2.6 - Position Tracking: Added POSITION_INGESTION queue
 * v2.4 - Entity Extraction: Added ENTITY_EXTRACTION queue
 * v2.2 - OAuth Content Services: (removed non-tabular sources)
 * v2.1 - Cloud API Edition: Added HUBSPOT
 * v2.0 - Palantir Edition: Added DATA_INGESTION
 */

import { Queue, QueueOptions } from 'bullmq';
import { getRedisConnection } from './redis';
import { queueLogger } from '@/lib/logger';

export const QUEUE_NAMES = {
  // (removed v6.0: SHOPIFY_WEBHOOKS — Shopify no longer in sources stack)
  OUTLOOK_WEBHOOKS: 'outlook-webhooks',
  PERSISTENCE_LOW_PRIORITY: 'persistence-low-priority',
  DATA_INGESTION: 'data-ingestion',
  WORKFLOW_EXECUTION: 'workflow-execution',
  PROFILE_SYNC: 'profile-sync',
  HUBSPOT_POLLING: 'hubspot-polling',
  // ENTITY_EXTRACTION: removed — objects sync from datasets directly
  // POSITION_INGESTION: 'position-ingestion', // no borrar
  // NETWORKER: 'networker', // deprecated
  NEO4J_SYNC: 'neo4j-sync',
  DIGITAL_TWIN: 'digital-twin',
  STUDIO_DIGEST: 'studio-digest',
  STUDIO_TRAINING_PAIRS: 'studio-training-pairs',
  STUDIO_TRAINING_STATUS: 'studio-training-status',
  CANVAS_WORKFLOW_EXECUTION: 'canvas-workflow-execution',
  GRAPH_IMPORT: 'graph-import',
  ACTION_TYPE_EXECUTION: 'action-type-execution',
  // Fase 6 — execution chains: dispatch worker consume this queue and invokes wrapper.
  CHAIN_DISPATCH: 'chain-dispatch',
  // ML training (PR3 of ML infra rebuild) — submission API enqueues, worker delegates to runner.
  ML_TRAINING: 'ml-training',
  // Pipeline deploy (Phase A) — POST /deploy enqueues; deploy-worker
  // progresses tasks JSONB on `deployed_pipelines` and publishes
  // updates to Redis channel `deploy:<deploymentId>` for SSE.
  PIPELINE_DEPLOY: 'pipeline-deploy',
  // Table export (execution engine) — POST /api/table-exports/run enqueues;
  // table-export-worker writes the dataset to the external destination table
  // per export_mode and progresses `table_export_runs.status`.
  TABLE_EXPORT: 'table-export',
  // Schedule execution engine — the engine's OWN orchestration queue. Time
  // triggers add repeatable jobs here; manual/update add one-off jobs. The
  // schedule-run worker resolves the build set from lineage and dispatches to
  // existing build queues; canonical run state lives in `schedule_runs`.
  SCHEDULE_RUN: 'schedule-run',
  // CDC sync activation — POST /api/cdc-syncs/run enqueues an activation job;
  // the cdc-worker runs Phase A (slot/publication setup + initial snapshot) and
  // marks the sync 'streaming'. The live WAL tail (Phase B) is owned by the CDC
  // manager (a leader-elected persistent subscription), not this queue. Canonical
  // run state lives in `cdc_sync_runs`.
  CDC_SYNC: 'cdc-sync',
  // REST API source — outbound webhook execution. POST /api/integrations/
  // restapi/webhooks/[id]/run enqueues a run; the restapi-webhooks-worker
  // executes the HTTP request via the restapi adapter and records the result
  // in `restapi_webhook_executions`. (The /run route also executes synchronously
  // for immediate UI feedback; this queue is the async/triggered path.)
  RESTAPI_WEBHOOKS: 'restapi-webhooks',
  // Lakehouse dual-write (Stage 0a). The iceberg-sync-poller follows the
  // commit ledger (dataset_transactions_all) and enqueues one publish per
  // committed dataset; the iceberg-sync-worker calls ml-runner to write the
  // Iceberg snapshot. The publish is an idempotent OVERWRITE, so attempts>1 is
  // safe. Canonical per-publish state lives in `iceberg_sync_log`. The queue is
  // created locally in lib/workers/iceberg/sync-poller.ts (peer of the polling
  // scheduler), not via a getter here.
  ICEBERG_SYNC: 'iceberg-sync',
  // Dataspaces (Fase 3) — el edc-sync-worker avanza la máquina de estados de
  // dataspace_transfers (negociación → agreement → transfer → COMPLETED)
  // consultando la Management API del conector. La cola se crea localmente en
  // lib/workers/edc/sync-worker.ts (peer del worker), no vía getter aquí.
  DATASPACE_SYNC: 'dataspace-sync',
  // Tenant provisioning (2026-08-05) — el webhook de Clerk encola aquí justo
  // tras crear la fila en `workspaces`; el worker llama a provisionTenant()
  // casi al instante en vez de esperar al barrido de 6h de
  // tenant-bucket-scheduler.ts, que se queda como red de reparación para los
  // casos en que este job agota sus reintentos. jobId = workspaceId (idempotente).
  TENANT_PROVISIONING: 'tenant-provisioning',
} as const;

export enum JobPriority { CRITICAL = 1, HIGH = 2, NORMAL = 3, LOW = 4 }

const getBaseQueueConfig = (queueName: string): QueueOptions => ({ connection: getRedisConnection(), defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: { age: 24 * 3600, count: 1000 }, removeOnFail: { age: 7 * 24 * 3600, count: 5000 } }, prefix: 'bull' });
const profileSyncQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PROFILE_SYNC).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 10000 }, priority: JobPriority.NORMAL } };
const dataIngestionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.DATA_INGESTION).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 5000 } } };
const workflowExecutionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.WORKFLOW_EXECUTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.HIGH } };
const outlookQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.OUTLOOK_WEBHOOKS).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL } };
const persistenceQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.LOW } };
const cloudApiQueueConfig = (queueName: string): QueueOptions => ({ ...getBaseQueueConfig(queueName), defaultJobOptions: { ...getBaseQueueConfig(queueName).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 500 }, removeOnFail: { age: 3 * 24 * 3600, count: 200 } } });

// const positionIngestionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.POSITION_INGESTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.POSITION_INGESTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 500 }, priority: JobPriority.HIGH, removeOnComplete: { age: 1800, count: 10000 }, removeOnFail: { age: 3600, count: 2000 } } }; // no borrar
// networkerQueueConfig — deprecated
const neo4jSyncQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.NEO4J_SYNC), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.NEO4J_SYNC).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 30000 }, priority: JobPriority.LOW, removeOnComplete: { age: 3600, count: 50 }, removeOnFail: { age: 86400, count: 100 } } };
const digitalTwinQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.DIGITAL_TWIN), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.DIGITAL_TWIN).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 30000 }, priority: JobPriority.LOW, removeOnComplete: { age: 3600, count: 50 }, removeOnFail: { age: 86400, count: 100 } } };
const studioDigestQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_DIGEST), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_DIGEST).defaultJobOptions, attempts: 2, backoff: { type: 'fixed', delay: 2000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 600, count: 200 }, removeOnFail: { age: 300, count: 100 } } };
const studioTrainingPairsQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_PAIRS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_PAIRS).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 3600, count: 100 }, removeOnFail: { age: 1800, count: 50 } } };
const canvasWorkflowExecutionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.HIGH, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 1000 } } };
const studioTrainingStatusQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_STATUS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.STUDIO_TRAINING_STATUS).defaultJobOptions, attempts: 1, backoff: { type: 'fixed', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 300, count: 50 }, removeOnFail: { age: 600, count: 50 } } };
const graphImportQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.GRAPH_IMPORT), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.GRAPH_IMPORT).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 3600, count: 200 }, removeOnFail: { age: 86400, count: 100 } } };
// Fase 3.7 — attempts:4 + exponential backoff. Idempotencia de Fase 2 (beginExecution UNIQUE on idempotency_key + replay semantics) cubre el riesgo de doble-ejecución en reintentos. Circuit breaker abierto al nivel delegate (Fase 3.6) propagará fallo al job; BullMQ reintentará el job entero tras backoff — para entonces el CB puede haberse cerrado.
const actionTypeExecutionQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.ACTION_TYPE_EXECUTION), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.ACTION_TYPE_EXECUTION).defaultJobOptions, attempts: 4, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 1000 } } };

// Fase 6 — chain dispatch queue: el dispatcher-worker (consumer Redis Streams) enqueue aquí un job por cada match; el chain-dispatch-worker lo consume y invoca el wrapper. attempts:3 — errors transitorios (Redis, Supabase) se reintentan, PERMISSION_DENIED u otros canonicos NO. Idempotency de Fase 2 cubre dobles ejecuciones en retries.
const chainDispatchQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.CHAIN_DISPATCH), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.CHAIN_DISPATCH).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 1500 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 1000 }, removeOnFail: { age: 7 * 24 * 3600, count: 2000 } } };

// ML training queue — runs can be long (minutes to hours). attempts:1 because the worker handles its own state machine via ml_training_runs.status; BullMQ retries would just confuse it. Failed runs surface as status='failed' with error filled in. Manual replay via /scripts/dlq-inspector.ts if needed.
const mlTrainingQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.ML_TRAINING), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.ML_TRAINING).defaultJobOptions, attempts: 1, backoff: { type: 'fixed', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 30 * 24 * 3600, count: 500 } } };

// Pipeline deploy queue — same reasoning as ML: long-running runs whose canonical state lives in `deployed_pipelines.status`. attempts:1 so a BullMQ retry doesn't spawn a second materialisation against the same outputs (would create duplicate datasets). Failed deploys land as status='failed' with `error_message` filled in; replay via the UI (the user clicks Deploy again).
const pipelineDeployQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.PIPELINE_DEPLOY), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.PIPELINE_DEPLOY).defaultJobOptions, attempts: 1, backoff: { type: 'fixed', delay: 5000 }, priority: JobPriority.HIGH, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 500 } } };

// Table export queue — same reasoning as ML/deploy: a Run's canonical state
// lives in `table_export_runs.status`, so attempts:1 prevents a BullMQ retry
// from re-writing the destination (which could duplicate rows). Failed runs
// surface as status='failed' with a structured error; the user re-runs.
const tableExportQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.TABLE_EXPORT), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.TABLE_EXPORT).defaultJobOptions, attempts: 1, backoff: { type: 'fixed', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 500 } } };

// Schedule-run queue — orchestration job whose canonical state lives in
// `schedule_runs.status`. attempts:1 matches the ML/deploy/table-export
// siblings: a BullMQ retry could re-dispatch child builds against the same
// targets. Time triggers self-heal on the next tick; manual re-fires via the API.
const scheduleRunQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.SCHEDULE_RUN), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.SCHEDULE_RUN).defaultJobOptions, attempts: 1, backoff: { type: 'fixed', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 500 } } };

// CDC sync activation queue — same reasoning as table-export: a Run's canonical
// state lives in `cdc_sync_runs.status`, so attempts:1 (a BullMQ retry would
// re-run the snapshot). The claim (queued → snapshotting) makes a replay a no-op
// anyway; failed activations surface a structured error and the user re-activates.
const cdcSyncQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.CDC_SYNC), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.CDC_SYNC).defaultJobOptions, attempts: 1, backoff: { type: 'fixed', delay: 5000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 500 } } };

// REST API webhooks — short outbound HTTP calls. Each execution row owns its own
// canonical state (queued→running→succeeded/failed), so attempts:2 only retries
// transient network errors; the execution row id is the jobId (idempotent).
const restapiWebhooksQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.RESTAPI_WEBHOOKS), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.RESTAPI_WEBHOOKS).defaultJobOptions, attempts: 2, backoff: { type: 'exponential', delay: 2000 }, priority: JobPriority.NORMAL, removeOnComplete: { age: 12 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 500 } } };

// Tenant provisioning — attempts:3 is safe because provisionTenant() is
// idempotent end-to-end (reuses the warehouse if it exists, reconciles grants
// by name), unlike the attempts:1 siblings above whose canonical state would
// duplicate writes on replay. priority:HIGH — a stuck signup is the worst
// possible first impression.
const tenantProvisioningQueueConfig: QueueOptions = { ...getBaseQueueConfig(QUEUE_NAMES.TENANT_PROVISIONING), defaultJobOptions: { ...getBaseQueueConfig(QUEUE_NAMES.TENANT_PROVISIONING).defaultJobOptions, attempts: 3, backoff: { type: 'exponential', delay: 3000 }, priority: JobPriority.HIGH, removeOnComplete: { age: 24 * 3600, count: 500 }, removeOnFail: { age: 7 * 24 * 3600, count: 500 } } };

// QUEUE SINGLETONS
let outlookWebhooksQueue: Queue | null = null; let persistenceQueue: Queue | null = null; let dataIngestionQueue: Queue | null = null; let workflowExecutionQueue: Queue | null = null; let profileSyncQueue: Queue | null = null; let hubspotPollingQueue: Queue | null = null;
// let positionIngestionQueue: Queue | null = null; // no borrar
let neo4jSyncQueue: Queue | null = null; let digitalTwinQueue: Queue | null = null; let studioDigestQueue: Queue | null = null; let studioTrainingPairsQueue: Queue | null = null; let studioTrainingStatusQueue: Queue | null = null; let canvasWorkflowExecutionQueue: Queue | null = null; let graphImportQueue: Queue | null = null; let actionTypeExecutionQueue: Queue | null = null; let chainDispatchQueue: Queue | null = null; let mlTrainingQueue: Queue | null = null; let pipelineDeployQueue: Queue | null = null; let tableExportQueue: Queue | null = null; let scheduleRunQueue: Queue | null = null; let cdcSyncQueue: Queue | null = null; let restapiWebhooksQueue: Queue | null = null; let tenantProvisioningQueue: Queue | null = null;

// QUEUE GETTERS
export const getProfileSyncQueue = (): Queue => { if (!profileSyncQueue) { profileSyncQueue = new Queue(QUEUE_NAMES.PROFILE_SYNC, profileSyncQueueConfig); profileSyncQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.PROFILE_SYNC }, 'Queue initialized'); } return profileSyncQueue; };
export const getDataIngestionQueue = (): Queue => { if (!dataIngestionQueue) { dataIngestionQueue = new Queue(QUEUE_NAMES.DATA_INGESTION, dataIngestionQueueConfig); dataIngestionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.DATA_INGESTION }, 'Queue initialized (Palantir)'); } return dataIngestionQueue; };
export const getWorkflowExecutionQueue = (): Queue => { if (!workflowExecutionQueue) { workflowExecutionQueue = new Queue(QUEUE_NAMES.WORKFLOW_EXECUTION, workflowExecutionQueueConfig); workflowExecutionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.WORKFLOW_EXECUTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.WORKFLOW_EXECUTION }, 'Queue initialized'); } return workflowExecutionQueue; };
export const getOutlookWebhooksQueue = (): Queue => { if (!outlookWebhooksQueue) { outlookWebhooksQueue = new Queue(QUEUE_NAMES.OUTLOOK_WEBHOOKS, outlookQueueConfig); outlookWebhooksQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.OUTLOOK_WEBHOOKS }, 'Queue initialized'); } return outlookWebhooksQueue; };
export const getPersistenceQueue = (): Queue => { if (!persistenceQueue) { persistenceQueue = new Queue(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, persistenceQueueConfig); persistenceQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY }, 'Queue initialized'); } return persistenceQueue; };
export const getHubSpotPollingQueue = (): Queue => { if (!hubspotPollingQueue) { hubspotPollingQueue = new Queue(QUEUE_NAMES.HUBSPOT_POLLING, cloudApiQueueConfig(QUEUE_NAMES.HUBSPOT_POLLING)); hubspotPollingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.HUBSPOT_POLLING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.HUBSPOT_POLLING }, 'Queue initialized'); } return hubspotPollingQueue; };

// export const getPositionIngestionQueue = (): Queue => { if (!positionIngestionQueue) { positionIngestionQueue = new Queue(QUEUE_NAMES.POSITION_INGESTION, positionIngestionQueueConfig); positionIngestionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.POSITION_INGESTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.POSITION_INGESTION }, 'Queue initialized'); } return positionIngestionQueue; }; // no borrar
// getNetworkerQueue — deprecated
export const getNeo4jSyncQueue = (): Queue => { if (!neo4jSyncQueue) { neo4jSyncQueue = new Queue(QUEUE_NAMES.NEO4J_SYNC, neo4jSyncQueueConfig); neo4jSyncQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.NEO4J_SYNC }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.NEO4J_SYNC }, 'Queue initialized (Neo4j Sync)'); } return neo4jSyncQueue; };
export const getDigitalTwinQueue = (): Queue => { if (!digitalTwinQueue) { digitalTwinQueue = new Queue(QUEUE_NAMES.DIGITAL_TWIN, digitalTwinQueueConfig); digitalTwinQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.DIGITAL_TWIN }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.DIGITAL_TWIN }, 'Queue initialized (Digital Twin)'); } return digitalTwinQueue; };
export const getStudioDigestQueue = (): Queue => { if (!studioDigestQueue) { studioDigestQueue = new Queue(QUEUE_NAMES.STUDIO_DIGEST, studioDigestQueueConfig); studioDigestQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.STUDIO_DIGEST }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.STUDIO_DIGEST }, 'Queue initialized (Studio Digest)'); } return studioDigestQueue; };
export const getStudioTrainingPairsQueue = (): Queue => { if (!studioTrainingPairsQueue) { studioTrainingPairsQueue = new Queue(QUEUE_NAMES.STUDIO_TRAINING_PAIRS, studioTrainingPairsQueueConfig); studioTrainingPairsQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.STUDIO_TRAINING_PAIRS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.STUDIO_TRAINING_PAIRS }, 'Queue initialized (Studio Training Pairs)'); } return studioTrainingPairsQueue; };
export const getStudioTrainingStatusQueue = (): Queue => { if (!studioTrainingStatusQueue) { studioTrainingStatusQueue = new Queue(QUEUE_NAMES.STUDIO_TRAINING_STATUS, studioTrainingStatusQueueConfig); studioTrainingStatusQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.STUDIO_TRAINING_STATUS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.STUDIO_TRAINING_STATUS }, 'Queue initialized (Studio Training Status)'); } return studioTrainingStatusQueue; };
export const getCanvasWorkflowExecutionQueue = (): Queue => { if (!canvasWorkflowExecutionQueue) { canvasWorkflowExecutionQueue = new Queue(QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION, canvasWorkflowExecutionQueueConfig); canvasWorkflowExecutionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION }, 'Queue initialized (Canvas Workflow Execution)'); } return canvasWorkflowExecutionQueue; };
export const getGraphImportQueue = (): Queue => { if (!graphImportQueue) { graphImportQueue = new Queue(QUEUE_NAMES.GRAPH_IMPORT, graphImportQueueConfig); graphImportQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.GRAPH_IMPORT }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.GRAPH_IMPORT }, 'Queue initialized (Graph Import)'); } return graphImportQueue; };
export const getActionTypeExecutionQueue = (): Queue => { if (!actionTypeExecutionQueue) { actionTypeExecutionQueue = new Queue(QUEUE_NAMES.ACTION_TYPE_EXECUTION, actionTypeExecutionQueueConfig); actionTypeExecutionQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.ACTION_TYPE_EXECUTION }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.ACTION_TYPE_EXECUTION }, 'Queue initialized (Action Type Execution)'); } return actionTypeExecutionQueue; };
// Fase 6 — chain dispatch queue (event-driven action_type triggers).
export const getChainDispatchQueue = (): Queue => { if (!chainDispatchQueue) { chainDispatchQueue = new Queue(QUEUE_NAMES.CHAIN_DISPATCH, chainDispatchQueueConfig); chainDispatchQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CHAIN_DISPATCH }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CHAIN_DISPATCH }, 'Queue initialized (Chain Dispatch)'); } return chainDispatchQueue; };
export const getMLTrainingQueue = (): Queue => { if (!mlTrainingQueue) { mlTrainingQueue = new Queue(QUEUE_NAMES.ML_TRAINING, mlTrainingQueueConfig); mlTrainingQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.ML_TRAINING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.ML_TRAINING }, 'Queue initialized (ML Training)'); } return mlTrainingQueue; };
export const getPipelineDeployQueue = (): Queue => { if (!pipelineDeployQueue) { pipelineDeployQueue = new Queue(QUEUE_NAMES.PIPELINE_DEPLOY, pipelineDeployQueueConfig); pipelineDeployQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.PIPELINE_DEPLOY }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.PIPELINE_DEPLOY }, 'Queue initialized (Pipeline Deploy)'); } return pipelineDeployQueue; };
export const getTableExportQueue = (): Queue => { if (!tableExportQueue) { tableExportQueue = new Queue(QUEUE_NAMES.TABLE_EXPORT, tableExportQueueConfig); tableExportQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.TABLE_EXPORT }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.TABLE_EXPORT }, 'Queue initialized (Table Export)'); } return tableExportQueue; };
export const getScheduleRunQueue = (): Queue => { if (!scheduleRunQueue) { scheduleRunQueue = new Queue(QUEUE_NAMES.SCHEDULE_RUN, scheduleRunQueueConfig); scheduleRunQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.SCHEDULE_RUN }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.SCHEDULE_RUN }, 'Queue initialized (Schedule Run)'); } return scheduleRunQueue; };
export const getCDCSyncQueue = (): Queue => { if (!cdcSyncQueue) { cdcSyncQueue = new Queue(QUEUE_NAMES.CDC_SYNC, cdcSyncQueueConfig); cdcSyncQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.CDC_SYNC }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.CDC_SYNC }, 'Queue initialized (CDC Sync)'); } return cdcSyncQueue; };
export const getRestapiWebhooksQueue = (): Queue => { if (!restapiWebhooksQueue) { restapiWebhooksQueue = new Queue(QUEUE_NAMES.RESTAPI_WEBHOOKS, restapiWebhooksQueueConfig); restapiWebhooksQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.RESTAPI_WEBHOOKS }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.RESTAPI_WEBHOOKS }, 'Queue initialized (REST API Webhooks)'); } return restapiWebhooksQueue; };
export const getTenantProvisioningQueue = (): Queue => { if (!tenantProvisioningQueue) { tenantProvisioningQueue = new Queue(QUEUE_NAMES.TENANT_PROVISIONING, tenantProvisioningQueueConfig); tenantProvisioningQueue.on('error', (e) => queueLogger.error({ error: e.message, queue: QUEUE_NAMES.TENANT_PROVISIONING }, 'Queue error')); queueLogger.info({ queue: QUEUE_NAMES.TENANT_PROVISIONING }, 'Queue initialized (Tenant Provisioning)'); } return tenantProvisioningQueue; };

// AGGREGATE
export const getAllQueues = (): Queue[] => [
  getOutlookWebhooksQueue(), getPersistenceQueue(),
  getDataIngestionQueue(), getWorkflowExecutionQueue(),
  getProfileSyncQueue(), getHubSpotPollingQueue(),
  // getPositionIngestionQueue(), // no borrar
  getNeo4jSyncQueue(), getDigitalTwinQueue(),
  getStudioDigestQueue(), getStudioTrainingPairsQueue(), getStudioTrainingStatusQueue(),
  getCanvasWorkflowExecutionQueue(), getGraphImportQueue(),
  getActionTypeExecutionQueue(),
  getMLTrainingQueue(),
  getPipelineDeployQueue(),
  getTableExportQueue(),
  getScheduleRunQueue(),
  getCDCSyncQueue(),
  getRestapiWebhooksQueue(),
  getTenantProvisioningQueue(),
];

export const closeAllQueues = async (): Promise<void> => {
  const queues = [
    outlookWebhooksQueue, persistenceQueue,
    dataIngestionQueue, workflowExecutionQueue,
    profileSyncQueue,
    hubspotPollingQueue,
    // positionIngestionQueue, // no borrar
    neo4jSyncQueue, digitalTwinQueue,
    studioDigestQueue, studioTrainingPairsQueue, studioTrainingStatusQueue,
    canvasWorkflowExecutionQueue, graphImportQueue, actionTypeExecutionQueue,
    mlTrainingQueue, pipelineDeployQueue, tableExportQueue, scheduleRunQueue, cdcSyncQueue, restapiWebhooksQueue, tenantProvisioningQueue,
  ].filter((q): q is Queue => q !== null);

  queueLogger.info({ count: queues.length }, 'Closing queues...');
  await Promise.all(queues.map(async (queue) => {
    try { await queue.close(); queueLogger.info({ queue: queue.name }, 'Queue closed'); }
    catch (error) { queueLogger.error({ error, queue: queue.name }, 'Error closing queue'); }
  }));

  outlookWebhooksQueue = null; persistenceQueue = null;
  dataIngestionQueue = null; workflowExecutionQueue = null;
  profileSyncQueue = null;
  hubspotPollingQueue = null;
  // positionIngestionQueue = null; // no borrar
  neo4jSyncQueue = null; digitalTwinQueue = null;
  studioDigestQueue = null; studioTrainingPairsQueue = null; studioTrainingStatusQueue = null;
  canvasWorkflowExecutionQueue = null; graphImportQueue = null;
  actionTypeExecutionQueue = null; mlTrainingQueue = null;
  pipelineDeployQueue = null; tableExportQueue = null; scheduleRunQueue = null; cdcSyncQueue = null; restapiWebhooksQueue = null; tenantProvisioningQueue = null;
};

const getQueueMap = (): Record<string, () => Queue> => ({
  [QUEUE_NAMES.OUTLOOK_WEBHOOKS]: getOutlookWebhooksQueue,
  [QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY]: getPersistenceQueue,
  [QUEUE_NAMES.DATA_INGESTION]: getDataIngestionQueue,
  [QUEUE_NAMES.WORKFLOW_EXECUTION]: getWorkflowExecutionQueue,
  [QUEUE_NAMES.PROFILE_SYNC]: getProfileSyncQueue,
  [QUEUE_NAMES.HUBSPOT_POLLING]: getHubSpotPollingQueue,
  // [QUEUE_NAMES.POSITION_INGESTION]: getPositionIngestionQueue, // no borrar
  // NETWORKER: deprecated
  [QUEUE_NAMES.NEO4J_SYNC]: getNeo4jSyncQueue,
  [QUEUE_NAMES.DIGITAL_TWIN]: getDigitalTwinQueue,
  [QUEUE_NAMES.STUDIO_DIGEST]: getStudioDigestQueue,
  [QUEUE_NAMES.STUDIO_TRAINING_PAIRS]: getStudioTrainingPairsQueue,
  [QUEUE_NAMES.STUDIO_TRAINING_STATUS]: getStudioTrainingStatusQueue,
  [QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION]: getCanvasWorkflowExecutionQueue,
  [QUEUE_NAMES.GRAPH_IMPORT]: getGraphImportQueue,
  [QUEUE_NAMES.ACTION_TYPE_EXECUTION]: getActionTypeExecutionQueue,
  [QUEUE_NAMES.ML_TRAINING]: getMLTrainingQueue,
  [QUEUE_NAMES.PIPELINE_DEPLOY]: getPipelineDeployQueue,
  [QUEUE_NAMES.TABLE_EXPORT]: getTableExportQueue,
  [QUEUE_NAMES.SCHEDULE_RUN]: getScheduleRunQueue,
  [QUEUE_NAMES.CDC_SYNC]: getCDCSyncQueue,
  [QUEUE_NAMES.RESTAPI_WEBHOOKS]: getRestapiWebhooksQueue,
  [QUEUE_NAMES.TENANT_PROVISIONING]: getTenantProvisioningQueue,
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
