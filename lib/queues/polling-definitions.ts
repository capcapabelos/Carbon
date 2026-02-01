// lib/queues/polling-definitions.ts
/**
 * Polling Queue Definitions
 * 
 * Define las colas de BullMQ para cada servicio de polling.
 * Cada servicio tiene su propia cola para:
 * - Aislar fallos (si Oracle falla, MySQL sigue funcionando)
 * - Escalar independientemente
 * - Monitorear por servicio
 * 
 * IMPORTAR EN definitions.ts:
 * ```typescript
 * export * from './polling-definitions';
 * ```
 */

import { Queue, QueueOptions } from 'bullmq';
import { createRedisConnection } from './redis';

// ============================================================================
// QUEUE NAMES
// ============================================================================

export const POLLING_QUEUE_NAMES = {
  // Databases
  ORACLE_POLLING: 'oracle-polling',
  MYSQL_POLLING: 'mysql-polling',
  POSTGRESQL_POLLING: 'postgresql-polling',
  SUPABASE_POLLING: 'supabase-polling',
  SQLSERVER_POLLING: 'sqlserver-polling',
  MONGODB_POLLING: 'mongodb-polling',
  DYNAMODB_POLLING: 'dynamodb-polling',
  FIREBASE_POLLING: 'firebase-polling',
  
  // Cloud Storage
  BOX_POLLING: 'box-polling',
  DROPBOX_POLLING: 'dropbox-polling',
  ONEDRIVE_POLLING: 'onedrive-polling',
  S3_POLLING: 's3-polling',
  GCS_POLLING: 'gcs-polling',
  
  // ERPs & CRMs (sin webhooks nativos)
  SAP_POLLING: 'sap-polling',
  NETSUITE_POLLING: 'netsuite-polling',
  QUICKBOOKS_POLLING: 'quickbooks-polling',
} as const;

// ============================================================================
// BASE CONFIG
// ============================================================================

const getPollingQueueConfig = (queueName: string): QueueOptions => ({
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 10000,  // 10s inicial para DBs
    },
    removeOnComplete: {
      age: 24 * 3600,  // 24 horas
      count: 500,
    },
    removeOnFail: {
      age: 7 * 24 * 3600,  // 7 días
      count: 100,
    },
  },
});

// ============================================================================
// QUEUE SINGLETONS
// ============================================================================

const pollingQueues: Map<string, Queue> = new Map();

/**
 * Obtiene o crea una cola de polling
 */
export function getPollingQueue(queueName: string): Queue {
  if (!pollingQueues.has(queueName)) {
    const queue = new Queue(queueName, getPollingQueueConfig(queueName));
    
    queue.on('error', (error) => {
      console.error(`[${queueName}] Queue error:`, error.message);
    });
    
    pollingQueues.set(queueName, queue);
    console.log(`📤 [${queueName}] Queue initialized`);
  }
  
  return pollingQueues.get(queueName)!;
}

// ============================================================================
// CONVENIENCE GETTERS
// ============================================================================

// Databases
export const getOraclePollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.ORACLE_POLLING);
export const getMySQLPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.MYSQL_POLLING);
export const getPostgreSQLPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.POSTGRESQL_POLLING);
export const getSupabasePollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.SUPABASE_POLLING);
export const getSQLServerPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.SQLSERVER_POLLING);
export const getMongoDBPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.MONGODB_POLLING);
export const getDynamoDBPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.DYNAMODB_POLLING);
export const getFirebasePollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.FIREBASE_POLLING);

// Cloud Storage
export const getBoxPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.BOX_POLLING);
export const getDropboxPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.DROPBOX_POLLING);
export const getOnedrivePollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.ONEDRIVE_POLLING);
export const getS3PollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.S3_POLLING);
export const getGCSPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.GCS_POLLING);

// ERPs & CRMs
export const getSAPPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.SAP_POLLING);
export const getNetsuitePollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.NETSUITE_POLLING);
export const getQuickBooksPollingQueue = () => getPollingQueue(POLLING_QUEUE_NAMES.QUICKBOOKS_POLLING);

// ============================================================================
// QUEUE MANAGEMENT
// ============================================================================

/**
 * Cierra todas las colas de polling
 */
export async function closeAllPollingQueues(): Promise<void> {
  const closePromises = Array.from(pollingQueues.values()).map(q => q.close());
  await Promise.all(closePromises);
  pollingQueues.clear();
  console.log('🛑 All polling queues closed');
}

/**
 * Obtiene métricas de una cola de polling
 */
export async function getPollingQueueMetrics(queueName: string): Promise<Record<string, number>> {
  const queue = pollingQueues.get(queueName);
  if (!queue) {
    return { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0, total: 0 };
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
}

/**
 * Obtiene métricas de todas las colas de polling
 */
export async function getAllPollingQueueMetrics(): Promise<Record<string, Record<string, number>>> {
  const metrics: Record<string, Record<string, number>> = {};
  
  for (const queueName of pollingQueues.keys()) {
    metrics[queueName] = await getPollingQueueMetrics(queueName);
  }
  
  return metrics;
}

// ============================================================================
// JOB HELPERS
// ============================================================================

export interface PollingJobData {
  userId: string;
  connectionId: string;
  jobType: 'discovery' | 'initial_load' | 'incremental_poll' | 'test_connection';
  tableConfig?: {
    tableName: string;
    schema?: string;
    strategy: 'timestamp' | 'sequence' | 'hash' | 'cdc' | 'full_scan';
    timestampColumn?: string;
    sequenceColumn?: string;
    customQuery?: string;
  };
}

/**
 * Encola un job de discovery
 */
export async function enqueueDiscovery(
  queueName: string,
  userId: string,
  connectionId: string
): Promise<string> {
  const queue = getPollingQueue(queueName);
  
  const job = await queue.add('discovery', {
    userId,
    connectionId,
    jobType: 'discovery',
  } as PollingJobData, {
    jobId: `discovery:${connectionId}:${Date.now()}`,
  });
  
  return job.id || 'unknown';
}

/**
 * Encola un job de initial load
 */
export async function enqueueInitialLoad(
  queueName: string,
  userId: string,
  connectionId: string,
  tableConfig: NonNullable<PollingJobData['tableConfig']>
): Promise<string> {
  const queue = getPollingQueue(queueName);
  
  const job = await queue.add('initial_load', {
    userId,
    connectionId,
    jobType: 'initial_load',
    tableConfig,
  } as PollingJobData, {
    jobId: `initial:${connectionId}:${tableConfig.tableName}:${Date.now()}`,
    attempts: 5,  // Más intentos para initial load
  });
  
  return job.id || 'unknown';
}

/**
 * Encola un job de poll incremental
 */
export async function enqueueIncrementalPoll(
  queueName: string,
  userId: string,
  connectionId: string,
  tableConfig: NonNullable<PollingJobData['tableConfig']>
): Promise<string> {
  const queue = getPollingQueue(queueName);
  
  const job = await queue.add('incremental_poll', {
    userId,
    connectionId,
    jobType: 'incremental_poll',
    tableConfig,
  } as PollingJobData, {
    jobId: `poll:${connectionId}:${tableConfig.tableName}:${Date.now()}`,
  });
  
  return job.id || 'unknown';
}

/**
 * Encola un test de conexión
 */
export async function enqueueConnectionTest(
  queueName: string,
  userId: string,
  connectionId: string
): Promise<string> {
  const queue = getPollingQueue(queueName);
  
  const job = await queue.add('test_connection', {
    userId,
    connectionId,
    jobType: 'test_connection',
  } as PollingJobData, {
    jobId: `test:${connectionId}:${Date.now()}`,
    priority: 1,  // Alta prioridad para tests
  });
  
  return job.id || 'unknown';
}