// lib/workers/polling/excel-polling-worker.ts
/**
 * Microsoft Excel Polling Worker
 *
 * Worker delgado: la lógica del adapter (Microsoft Graph API, OAuth,
 * range slicing, 429 retry, token refresh, streaming) vive en
 *   lib/workers/adapters/cloud/excel-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType`
 *   - Instanciar el adapter
 *
 * Capa 1 (graphFetch con 429 retry + auto token refresh) y Capa 2
 * (range slicing native streaming via `range(address='...')`) viven
 * en el adapter file. Capas 3 y 4 (COPY threshold + estimated_rows
 * hint) se activan automáticamente vía BasePollingWorker porque el
 * adapter reporta `usedRange.rowCount` real en discoverTables().
 *
 * Soporta:
 *   - Microsoft 365 personal y business
 *   - OneDrive Personal y OneDrive for Business
 *   - SharePoint Document Libraries
 *   - Auth: accessToken directo OR client_credentials (OAuth2 app-only)
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { ExcelAdapter } from '@/lib/workers/adapters/cloud/excel-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class ExcelPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.EXCEL_POLLING;
  }

  get serviceType(): string {
    return 'excel';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new ExcelAdapter();
  }
}

export function createExcelPollingWorker(): ExcelPollingWorker {
  return new ExcelPollingWorker();
}

export default createExcelPollingWorker;
