// lib/workers/polling/azure-polling-worker.ts
/**
 * Azure Cosmos DB Polling Worker
 *
 * Worker delgado: la lógica del adapter (HTTP, auth HMAC, continuation
 * tokens, 429 retry, streaming) vive en
 *   lib/workers/adapters/cloud/cosmosdb-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType` ('azure' por compatibilidad histórica
 *     con syncs y credenciales en DB — el nombre interno se mantiene,
 *     el display name de cara al usuario es "Azure Cosmos DB")
 *   - Instanciar el adapter
 *
 * Capa 1 (HTTP keep-alive + 429 backoff) y Capa 2 (continuation token
 * pagination + native streamRows) viven en el adapter file. Capas 3 y 4
 * (COPY threshold + estimated_rows hint) se activan automáticamente vía
 * BasePollingWorker porque el adapter ahora reporta estimatedRows reales
 * en discoverTables() — sin code change adicional.
 *
 * Soporta:
 *   - Azure Cosmos DB SQL API (NoSQL document store)
 *   - Auth: SharedKey (master key)
 *   - Containers particionados (cross-partition queries habilitadas)
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { CosmosDBAdapter } from '@/lib/workers/adapters/cloud/cosmosdb-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class AzurePollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.AZURE_POLLING;
  }

  get serviceType(): string {
    return 'azure';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new CosmosDBAdapter();
  }
}

export function createAzurePollingWorker(): AzurePollingWorker {
  return new AzurePollingWorker();
}

export default createAzurePollingWorker;
