// lib/workers/polling/index.ts
/**
 * Polling Workers Index
 * 
 * v2.0: +ExcelPollingWorker, +AzurePollingWorker
 * 
 * Exporta todos los polling workers disponibles.
 * Cada servicio tiene su propio worker que extiende BasePollingWorker.
 * 
 * USO:
 * ```typescript
 * import { createMySQLPollingWorker } from '@/lib/workers/polling';
 * 
 * const mysqlWorker = createMySQLPollingWorker();
 * mysqlWorker.start();
 * ```
 * 
 * NOTA: Oracle usa un patrón diferente (devuelve BullMQ Worker directamente).
 * Los demás devuelven instancias de BasePollingWorker con .start()/.stop().
 */

// ============================================================================
// COMMON INTERFACE
// ============================================================================

/**
 * Interfaz común para todos los polling workers.
 * Oracle devuelve BullMQ Worker (sin .start()), los demás extienden BasePollingWorker.
 * Esta interfaz unifica ambos patrones.
 */
export interface IPollingWorker {
  start?: () => any;
  stop?: () => any;
  close?: () => Promise<void>;  // BullMQ Worker usa .close() en vez de .stop()
}

// ============================================================================
// BASE CLASS & TYPES
// ============================================================================

export {
  BasePollingWorker,
  BaseDatabaseAdapter,
  type PollingJobData,
  type TableSchema,
  type FetchResult,
  type ConnectionCredentials,
  type PollingStrategy,
} from './base-polling-worker';

// ============================================================================
// WORKER EXPORTS
// ============================================================================

// Oracle devuelve BullMQ Worker (no clase), solo exportar factory
export { createOraclePollingWorker } from './oracle-polling-worker';

// Los demás exportan tanto la clase como la factory
export { MySQLPollingWorker, createMySQLPollingWorker } from './mysql-polling-worker';
export { PostgreSQLPollingWorker, createPostgreSQLPollingWorker } from './postgresql-polling-worker';
// (removed v6.0: SupabasePollingWorker — Supabase no longer in sources stack)
export { SQLServerPollingWorker, createSQLServerPollingWorker } from './sqlserver-polling-worker';
export { DynamoDBPollingWorker, createDynamoDBPollingWorker } from './dynamodb-polling-worker';

// 🆕 v2.0: Microsoft services
export { ExcelPollingWorker, createExcelPollingWorker } from './excel-polling-worker';
export { AzurePollingWorker, createAzurePollingWorker } from './azure-polling-worker';

// 🆕 v5.0: HubSpot migrated to BasePollingWorker pattern (was standalone hubspot-worker.ts)
export { HubSpotPollingWorker, createHubSpotPollingWorker } from './hubspot-polling-worker';

// 🆕 Amazon S3 (object storage — prefix→dataset)
export { S3PollingWorker, createS3PollingWorker } from './s3-polling-worker';

// ============================================================================
// WORKER REGISTRY
// ============================================================================

import { createOraclePollingWorker } from './oracle-polling-worker';
import { createMySQLPollingWorker } from './mysql-polling-worker';
import { createPostgreSQLPollingWorker } from './postgresql-polling-worker';
import { createSQLServerPollingWorker } from './sqlserver-polling-worker';
import { createDynamoDBPollingWorker } from './dynamodb-polling-worker';
import { createExcelPollingWorker } from './excel-polling-worker';
import { createAzurePollingWorker } from './azure-polling-worker';
import { createHubSpotPollingWorker } from './hubspot-polling-worker';
import { createS3PollingWorker } from './s3-polling-worker';

type PollingWorkerFactory = () => IPollingWorker;

/**
 * Registry de todos los polling workers disponibles
 */
export const POLLING_WORKER_REGISTRY: Record<string, PollingWorkerFactory> = {
  oracle: createOraclePollingWorker as PollingWorkerFactory,
  mysql: createMySQLPollingWorker as PollingWorkerFactory,
  postgresql: createPostgreSQLPollingWorker as PollingWorkerFactory,
  sqlserver: createSQLServerPollingWorker as PollingWorkerFactory,
  dynamodb: createDynamoDBPollingWorker as PollingWorkerFactory,
  // 🆕 v2.0
  excel: createExcelPollingWorker as PollingWorkerFactory,
  azure: createAzurePollingWorker as PollingWorkerFactory,
  // 🆕 v5.0
  hubspot: createHubSpotPollingWorker as PollingWorkerFactory,
  // 🆕 Amazon S3
  s3: createS3PollingWorker as PollingWorkerFactory,
};

export type PollingWorkerType = keyof typeof POLLING_WORKER_REGISTRY;

/**
 * Crea un worker por tipo de servicio
 */
export function createPollingWorker(type: PollingWorkerType): IPollingWorker {
  const factory = POLLING_WORKER_REGISTRY[type];
  if (!factory) {
    throw new Error(`Unknown polling worker type: ${type}`);
  }
  return factory();
}

/**
 * Inicia un worker (maneja ambos patrones: BasePollingWorker y BullMQ Worker)
 */
function startWorker(worker: IPollingWorker): void {
  if (typeof worker.start === 'function') {
    worker.start();
  }
  // BullMQ Workers inician automáticamente al instanciarse, no necesitan .start()
}

/**
 * Detiene un worker (maneja ambos patrones)
 */
async function stopWorker(worker: IPollingWorker): Promise<void> {
  if (typeof worker.stop === 'function') {
    await worker.stop();
  } else if (typeof worker.close === 'function') {
    await worker.close();
  }
}

/**
 * Inicia todos los polling workers configurados
 */
export function startAllPollingWorkers(
  enabledWorkers?: PollingWorkerType[]
): Map<PollingWorkerType, IPollingWorker> {
  const workers = new Map<PollingWorkerType, IPollingWorker>();

  const workersToStart = enabledWorkers || Object.keys(POLLING_WORKER_REGISTRY);

  for (const type of workersToStart) {
    try {
      const worker = createPollingWorker(type);
      startWorker(worker);
      workers.set(type, worker);
    } catch (error) {
      console.error(`Failed to start ${type} polling worker:`, error);
    }
  }

  return workers;
}

/**
 * Detiene todos los workers
 */
export async function stopAllPollingWorkers(
  workers: Map<PollingWorkerType, IPollingWorker>
): Promise<void> {
  const stopPromises = Array.from(workers.values()).map(w => stopWorker(w));
  await Promise.all(stopPromises);
}
