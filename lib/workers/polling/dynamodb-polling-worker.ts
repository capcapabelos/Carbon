// lib/workers/polling/dynamodb-polling-worker.ts
/**
 * AWS DynamoDB Polling Worker
 *
 * Worker delgado: la lógica del adapter (AWS SDK v3, paginateScan,
 * adaptive retry, streaming) vive en
 *   lib/workers/adapters/cloud/dynamodb-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType`
 *   - Instanciar el adapter
 *
 * Capa 1 (adaptive retry + maxAttempts) y Capa 2 (paginateScan native
 * streaming) viven en el adapter file. Capas 3 y 4 (COPY threshold +
 * estimated_rows hint) se activan automáticamente vía BasePollingWorker
 * porque el adapter reporta `DescribeTable.ItemCount` real en
 * discoverTables().
 *
 * Soporta:
 *   - DynamoDB Tables (provisioned + on-demand)
 *   - DynamoDB Global Tables
 *   - DynamoDB Local (via endpoint override)
 *   - STS temporary credentials (via sessionToken)
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { DynamoDBAdapter } from '@/lib/workers/adapters/cloud/dynamodb-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class DynamoDBPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.DYNAMODB_POLLING;
  }

  get serviceType(): string {
    return 'dynamodb';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new DynamoDBAdapter();
  }
}

export function createDynamoDBPollingWorker(): DynamoDBPollingWorker {
  return new DynamoDBPollingWorker();
}

export default createDynamoDBPollingWorker;
