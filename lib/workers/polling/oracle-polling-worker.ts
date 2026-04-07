// lib/workers/polling/oracle-polling-worker.ts
/**
 * Oracle Database Polling Worker
 *
 * Worker delgado: la lógica del adapter (pool, streaming, queries) vive en
 *   lib/workers/adapters/database/oracle-adapter.ts
 *
 * Responsabilidades de este archivo:
 *   - Registrar la queue (`queueName`)
 *   - Declarar el `serviceType`
 *   - Instanciar el adapter
 *   - Override `handleDiscovery` para enriquecer credential metadata con
 *     `database_info` (Oracle-specific — versión, service_name, instance_name)
 *   - Override `processJob` para despachar el job custom `sync_table` y
 *     traducir errores Oracle a mensajes user-friendly
 *   - `handleSyncTableJob` — single-table on-demand profiling (v3.2: direct
 *     persist a través de DatasetWriter)
 *
 * Capa 1 (pool de conexiones) eliminó el override de `tableConcurrency`.
 * El adapter ahora usa `oracledb.createPool()` y soporta queries concurrentes
 * sobre conexiones distintas, así que heredamos el default de 5 del
 * `BasePollingWorker`. Configurable vía `ORACLE_TABLE_CONCURRENCY` env var.
 *
 * Soporta:
 *   - Oracle 11g, 12c, 18c, 19c, 21c
 *   - Oracle ATP / ADW (Autonomous Database) con TLS / mTLS
 *   - Oracle XE (local dev — bajar ORACLE_POOL_MAX a 5 si tu instancia
 *     tiene cap bajo de procesos)
 */

import { Job, Worker } from 'bullmq';
import {
  BasePollingWorker,
  BaseDatabaseAdapter,
  PollingJobData,
} from './base-polling-worker';
import { DatasetWriter } from './dataset-writer';
import { OracleAdapter } from '@/lib/workers/adapters/database/oracle-adapter';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// FRIENDLY ERROR MESSAGES
// ============================================================================

/**
 * Translates Oracle/oracledb error codes to user-facing messages. Lives in
 * the worker (not the adapter) because it's UI-facing translation, not
 * database logic.
 */
function getFriendlyError(message: string): string {
  if (message.includes('ORA-01017')) return 'Usuario o contraseña incorrectos.';
  if (message.includes('ORA-12506') || message.includes('NJS-511'))
    return 'No se pudo conectar al servidor Oracle.';
  if (message.includes('ORA-12541')) return 'Servidor Oracle no encontrado.';
  if (message.includes('ORA-12514')) return 'Service name no encontrado.';
  if (message.includes('NJS-500') || message.includes('timeout'))
    return 'Tiempo de conexión agotado.';
  if (message.includes('decrypt') || message.includes('cipher'))
    return 'Error al descifrar credenciales. Reconecta Oracle.';
  if (message.includes('NJS-515'))
    return 'Formato de connection string no reconocido. Intentando conversión automática...';
  return message.length > 200 ? message.substring(0, 200) + '...' : message;
}

// ============================================================================
// ORACLE POLLING WORKER
// ============================================================================

export class OraclePollingWorker extends BasePollingWorker {
  get queueName(): string {
    return 'oracle-polling';
  }

  get serviceType(): string {
    return 'oracle';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new OracleAdapter();
  }

  // ==========================================================================
  // Override: Discovery — enrich metadata with Oracle database info
  // ==========================================================================

  protected async handleDiscovery(
    userId: string,
    connectionId: string
  ): Promise<void> {
    const adapter = this.adapter as OracleAdapter;

    let dbInfo = {
      version: 'Unknown',
      serviceName: 'Unknown',
      instanceName: 'Unknown',
    };
    try {
      dbInfo = await adapter.getDatabaseInfo();
    } catch {
      /* non-fatal — discovery still proceeds */
    }

    // Run base discovery
    await super.handleDiscovery(userId, connectionId);

    // Enrich credential metadata with Oracle-specific database info
    await this.updateCredentialMetadata(connectionId, {
      database_info: dbInfo,
    });
  }

  // ==========================================================================
  // Override: processJob — handle Oracle-specific 'sync_table' + friendly errors
  // ==========================================================================

  protected async processJob(job: Job<PollingJobData>): Promise<void> {
    const jobType = job.data.jobType as string;

    if (jobType === 'sync_table') {
      return this.handleSyncTableJob(job);
    }

    try {
      await super.processJob(job);
    } catch (err: any) {
      const connectionId = job.data.credentialId || job.data.connectionId;
      if (connectionId) {
        await this.updateCredentialMetadata(connectionId, {
          status: 'error',
          error: getFriendlyError(err.message),
        });
      }
      throw err;
    }
  }

  // ==========================================================================
  // sync_table: Single-table on-demand profiling (v3.2: direct persist)
  // ==========================================================================

  private async handleSyncTableJob(job: Job<PollingJobData>): Promise<void> {
    const { userId } = job.data;
    const connectionId = job.data.credentialId || job.data.connectionId;
    const tableName =
      (job.data as any).tableName || job.data.tableConfig?.tableName;

    if (!connectionId) throw new Error('Missing credentialId');
    if (!tableName) throw new Error('tableName required for sync_table');

    const credentials = await this.getCredentials(userId, connectionId);
    if (!credentials) throw new Error('Credentials not found');

    try {
      await this.adapter.connect(credentials);
      await this.updateCredentialMetadata(connectionId, { status: 'verified' });

      workerLogger.info(
        { userId, tableName },
        `📊 [Oracle] Single table profile: ${tableName}`
      );

      const allTables = await this.adapter.discoverTables();
      const tableInfo = allTables.find(t => t.tableName === tableName);
      if (!tableInfo) throw new Error(`Table ${tableName} not found`);

      const totalRows = await this.adapter.getRowCount(
        tableName, tableInfo.schema
      );
      const recentRows = await this.adapter.fetchRecentRows({
        tableName,
        schema: tableInfo.schema,
        limit: 100,
        timestampColumn: tableInfo.suggestedTimestampColumn,
      });

      // ── v6.0: Write via DatasetWriter instead of data_signals ──
      if (recentRows.length > 0) {
        const metadata = await this.getCredentialMetadata(connectionId);
        const writer = new DatasetWriter(userId, connectionId, this.serviceType);
        await writer.init(metadata);

        const schema = this.columnsToSchema(tableInfo.columns);
        await writer.writeDataset(
          tableName,
          schema,
          recentRows,
          'SNAPSHOT',
          {
            ingestion_source: 'oracle_polling',
            job_type: 'table_profile',
            table_name: tableName,
            total_rows: totalRows,
            recent_rows_ingested: recentRows.length,
          }
        );
      }

      workerLogger.info(
        { userId, tableName, totalRows, recentRows: recentRows.length },
        `✅ [Oracle] Single table profile complete`
      );
    } catch (err: any) {
      await this.updateCredentialMetadata(connectionId, {
        status: 'error',
        error: getFriendlyError(err.message),
      });
      throw err;
    } finally {
      await this.adapter.disconnect();
    }
  }
}

// ============================================================================
// FACTORY
// ============================================================================

export function createOraclePollingWorker(): Worker {
  const instance = new OraclePollingWorker();
  return instance.start();
}

export default createOraclePollingWorker;
