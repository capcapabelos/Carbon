// lib/workers/polling/mysql-polling-worker.ts
/**
 * MySQL Database Polling Worker
 *
 * Worker delgado: la lógica del adapter vive en
 *   lib/workers/adapters/database/mysql-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType`
 *   - Instanciar el adapter
 *
 * Capa 1 (pool de conexiones) eliminó el override de `tableConcurrency`.
 * El adapter ahora usa `mysql2/promise.createPool()` y soporta queries
 * concurrentes de forma segura, así que heredamos el default de 5 del
 * `BasePollingWorker`. Configurable vía `MYSQL_TABLE_CONCURRENCY` env var.
 *
 * Soporta:
 *   - MySQL 5.7+, 8.0+
 *   - MariaDB 10.x+
 *   - Amazon RDS MySQL
 *   - Azure Database for MySQL
 *   - Google Cloud SQL
 *   - PlanetScale (ver MYSQL_POOL_SIZE en el adapter)
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { MySQLAdapter } from '@/lib/workers/adapters/database/mysql-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class MySQLPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.MYSQL_POLLING;
  }

  get serviceType(): string {
    return 'mysql';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new MySQLAdapter();
  }
}

export function createMySQLPollingWorker(): MySQLPollingWorker {
  return new MySQLPollingWorker();
}

export default createMySQLPollingWorker;
