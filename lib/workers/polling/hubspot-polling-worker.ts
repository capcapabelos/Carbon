// lib/workers/polling/hubspot-polling-worker.ts
/**
 * HubSpot Polling Worker
 *
 * Worker delgado: la lógica del adapter (auth, retry, paginación,
 * streaming) vive en
 *   lib/workers/adapters/cloud/hubspot-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType`
 *   - Instanciar el adapter
 *
 * Capa 1 (429 retry + 5xx + network resilience) y Capa 2 (after-cursor
 * streaming + incremental search) viven en el adapter file. Capas 3 y 4
 * (COPY threshold + estimated_rows hint) se activan automáticamente vía
 * BasePollingWorker porque el adapter reporta `total` real desde el
 * /search endpoint en discoverTables().
 *
 * Migración Camino A: este worker reemplaza al legacy
 * `lib/workers/hubspot-worker.ts` que escribía markdown summaries a
 * `data_signals`. El nuevo path persiste filas estructuradas a
 * `dataset_rows` igual que MySQL/PG/Cosmos/etc.
 *
 * Soporta:
 *   - HubSpot CRM v3 API
 *   - Auth: Private App Token o legacy API key
 *   - 16 resources: contacts, companies, deals, tickets, products,
 *     line_items, notes, emails, calls, meetings, tasks, deal_pipelines,
 *     ticket_pipelines, owners, lists, email_events
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { HubSpotAdapter } from '@/lib/workers/adapters/cloud/hubspot-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class HubSpotPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.HUBSPOT_POLLING;
  }

  get serviceType(): string {
    return 'hubspot';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new HubSpotAdapter();
  }
}

export function createHubSpotPollingWorker(): HubSpotPollingWorker {
  return new HubSpotPollingWorker();
}

export default createHubSpotPollingWorker;
