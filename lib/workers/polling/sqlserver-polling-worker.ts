// lib/workers/polling/sqlserver-polling-worker.ts
/**
 * SQL Server Database Polling Worker
 *
 * Worker delgado: la lógica del adapter (pool, streaming, queries) vive en
 *   lib/workers/adapters/database/sqlserver-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType`
 *   - Instanciar el adapter
 *
 * Capa 1 (pool) ya estaba: SQL Server siempre usó `mssql.ConnectionPool` y
 * `tableConcurrency=5` heredado del base. Capa 2 añadió `streamRows()`
 * nativo via `Request.toReadableStream()` en el adapter file.
 *
 * Soporta:
 *   - SQL Server 2012, 2014, 2016, 2017, 2019, 2022
 *   - Azure SQL Database
 *   - Azure SQL Managed Instance
 *   - Amazon RDS SQL Server
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { SQLServerAdapter } from '@/lib/workers/adapters/database/sqlserver-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class SQLServerPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.SQLSERVER_POLLING;
  }

  get serviceType(): string {
    return 'sqlserver';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new SQLServerAdapter();
  }
}

export function createSQLServerPollingWorker(): SQLServerPollingWorker {
  return new SQLServerPollingWorker();
}

export default createSQLServerPollingWorker;
