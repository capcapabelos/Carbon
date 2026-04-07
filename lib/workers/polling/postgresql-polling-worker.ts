// lib/workers/polling/postgresql-polling-worker.ts
/**
 * PostgreSQL Database Polling Worker
 *
 * Worker delgado: la lógica del adapter (pool, streaming, queries) vive en
 *   lib/workers/adapters/database/postgresql-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType`
 *   - Instanciar el adapter
 *
 * Capa 1 (pool) ya estaba: Postgres siempre usó `pg.Pool` y `tableConcurrency=5`
 * heredado del base. Capa 2 añadió `streamRows()` nativo via pg-query-stream
 * (server-side cursor) en el adapter file.
 *
 * Soporta:
 *   - PostgreSQL 12+
 *   - Amazon RDS PostgreSQL
 *   - Azure Database for PostgreSQL
 *   - Neon (serverless)
 *   - CockroachDB (compatible)
 *   - Supabase via direct postgres connection (path supabaseUrl)
 *
 * Nota: Supabase via REST/PostgREST tiene su propio worker en
 * `supabase-polling-worker.ts` — usa el cliente `@supabase/supabase-js`
 * y NO comparte código con este adapter.
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
} from './base-polling-worker';
import { PostgreSQLAdapter } from '@/lib/workers/adapters/database/postgresql-adapter';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';

export class PostgreSQLPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.POSTGRESQL_POLLING;
  }

  get serviceType(): string {
    return 'postgresql';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new PostgreSQLAdapter();
  }
}

export function createPostgreSQLPollingWorker(): PostgreSQLPollingWorker {
  return new PostgreSQLPollingWorker();
}

export default createPostgreSQLPollingWorker;
