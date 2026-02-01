// lib/workers/polling/base-polling-worker.ts
/**
 * Base Polling Worker (Abstract Class)
 * 
 * Clase base que define el patrón para TODOS los polling workers.
 * Cada servicio (Oracle, MySQL, DynamoDB, etc.) extiende esta clase.
 * 
 * FILOSOFÍA:
 * - Cada servicio tiene su propio worker
 * - La lógica común está aquí
 * - Los servicios solo implementan la conexión y fetch
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { getDataIngestionQueue, getPersistenceQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export type PollingStrategy = 'timestamp' | 'sequence' | 'hash' | 'cdc' | 'full_scan';

export interface PollingJobData {
  userId: string;
  connectionId: string;
  jobType: 'discovery' | 'initial_load' | 'incremental_poll' | 'test_connection';
  tableConfig?: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    customQuery?: string;
  };
}

export interface TableSchema {
  tableName: string;
  schema: string;
  columns: Array<{
    name: string;
    type: string;
    nullable: boolean;
    isPrimaryKey: boolean;
  }>;
  estimatedRows: number;
  hasTimestampColumn: boolean;
  suggestedTimestampColumn?: string;
  hasSequenceColumn: boolean;
  suggestedSequenceColumn?: string;
}

export interface FetchResult {
  rows: Record<string, any>[];
  lastValue: string | number | null;
  hasMore: boolean;
}

export interface ConnectionCredentials {
  [key: string]: any;
}

// ============================================================================
// ABSTRACT DATABASE ADAPTER
// ============================================================================

export abstract class BaseDatabaseAdapter {
  protected credentials: ConnectionCredentials | null = null;

  /**
   * Nombre del servicio (para logs)
   */
  abstract get serviceName(): string;

  /**
   * Conecta al servicio usando las credenciales
   */
  abstract connect(credentials: ConnectionCredentials): Promise<void>;

  /**
   * Desconecta del servicio
   */
  abstract disconnect(): Promise<void>;

  /**
   * Prueba la conexión
   */
  abstract testConnection(): Promise<boolean>;

  /**
   * Descubre las tablas/colecciones disponibles
   */
  abstract discoverTables(): Promise<TableSchema[]>;

  /**
   * Obtiene filas de una tabla con la estrategia especificada
   */
  abstract fetchRows(config: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    lastValue?: string | number | null;
    limit?: number;
    customQuery?: string;
  }): Promise<FetchResult>;

  /**
   * Genera un ID único para una fila
   */
  abstract getRowId(row: Record<string, any>, tableName: string): string;
}

// ============================================================================
// BASE POLLING WORKER
// ============================================================================

export abstract class BasePollingWorker {
  protected worker: Worker | null = null;
  protected adapter: BaseDatabaseAdapter;

  /**
   * Nombre de la cola de BullMQ para este worker
   */
  abstract get queueName(): string;

  /**
   * Tipo de servicio (para metadata)
   */
  abstract get serviceType(): string;

  /**
   * Crea una instancia del adaptador específico
   */
  abstract createAdapter(): BaseDatabaseAdapter;

  constructor() {
    this.adapter = this.createAdapter();
  }

  // ============================================================================
  // CREDENTIAL MANAGEMENT
  // ============================================================================

  /**
   * Obtiene las credenciales de una conexión
   */
  protected async getCredentials(
    userId: string,
    connectionId: string
  ): Promise<ConnectionCredentials | null> {
    const { data, error } = await supabaseAdmin
      .from('api_connections')
      .select('credentials_encrypted, metadata')
      .eq('id', connectionId)
      .eq('user_id', userId)
      .single();

    if (error || !data) {
      workerLogger.error({ userId, connectionId, error }, `[${this.serviceType}] Connection not found`);
      return null;
    }

    // TODO: Implementar decryption real
    // Por ahora asumimos que están en metadata.credentials
    return data.metadata?.credentials || data.credentials_encrypted;
  }

  // ============================================================================
  // POLLING STATE MANAGEMENT
  // ============================================================================

  protected async getPollingState(connectionId: string, tableName: string) {
    const { data } = await supabaseAdmin
      .from('polling_states')
      .select('*')
      .eq('connection_id', connectionId)
      .eq('table_name', tableName)
      .single();

    return data;
  }

  protected async updatePollingState(state: {
    connectionId: string;
    tableName: string;
    lastPollAt?: string;
    lastValue?: string | number | null;
    strategy?: PollingStrategy;
    rowsProcessed?: number;
    status?: string;
    errorMessage?: string;
  }): Promise<void> {
    await supabaseAdmin
      .from('polling_states')
      .upsert({
        connection_id: state.connectionId,
        table_name: state.tableName,
        last_poll_at: state.lastPollAt || new Date().toISOString(),
        last_value: state.lastValue !== undefined ? String(state.lastValue) : null,
        strategy: state.strategy,
        rows_processed: state.rowsProcessed,
        status: state.status || 'active',
        error_message: state.errorMessage,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'connection_id, table_name' });
  }

  // ============================================================================
  // JOB HANDLERS
  // ============================================================================

  /**
   * Handler principal del job
   */
  protected async processJob(job: Job<PollingJobData>): Promise<void> {
    const { userId, connectionId, jobType, tableConfig } = job.data;

    workerLogger.info({
      userId,
      connectionId,
      jobType,
      table: tableConfig?.tableName,
      service: this.serviceType,
    }, `🔄 [${this.serviceType}] Starting ${jobType} job`);

    // 1. Obtener credenciales
    const credentials = await this.getCredentials(userId, connectionId);
    if (!credentials) {
      throw new Error('Connection credentials not found');
    }

    // 2. Conectar
    try {
      await this.adapter.connect(credentials);

      // 3. Ejecutar según tipo de job
      switch (jobType) {
        case 'test_connection':
          await this.handleTestConnection(userId, connectionId);
          break;

        case 'discovery':
          await this.handleDiscovery(userId, connectionId);
          break;

        case 'initial_load':
          if (!tableConfig) throw new Error('tableConfig required for initial_load');
          await this.handleInitialLoad(userId, connectionId, tableConfig, job);
          break;

        case 'incremental_poll':
          if (!tableConfig) throw new Error('tableConfig required for incremental_poll');
          await this.handleIncrementalPoll(userId, connectionId, tableConfig);
          break;
      }

    } finally {
      await this.adapter.disconnect();
    }
  }

  /**
   * Test de conexión
   * FIX: Reemplazado supabaseAdmin.sql`` con read-merge-update
   */
  protected async handleTestConnection(userId: string, connectionId: string): Promise<void> {
    const isConnected = await this.adapter.testConnection();

    // Leer metadata actual y mergear last_test_result
    const { data: current } = await supabaseAdmin
      .from('api_connections')
      .select('metadata')
      .eq('id', connectionId)
      .single();

    const updatedMetadata = {
      ...(current?.metadata as Record<string, any> || {}),
      last_test_result: isConnected,
    };

    await supabaseAdmin
      .from('api_connections')
      .update({
        status: isConnected ? 'active' : 'error',
        last_tested_at: new Date().toISOString(),
        metadata: updatedMetadata,
      })
      .eq('id', connectionId);

    workerLogger.info({
      userId,
      connectionId,
      isConnected,
    }, `🔌 [${this.serviceType}] Connection test: ${isConnected ? 'SUCCESS' : 'FAILED'}`);
  }

  /**
   * Discovery de schema
   */
  protected async handleDiscovery(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId, connectionId }, `🔍 [${this.serviceType}] Scanning schema...`);

    const tables = await this.adapter.discoverTables();

    workerLogger.info({
      userId,
      connectionId,
      tablesFound: tables.length,
    }, `📊 [${this.serviceType}] Schema scan complete`);

    // Guardar schema
    await supabaseAdmin
      .from('discovered_schemas')
      .upsert({
        connection_id: connectionId,
        user_id: userId,
        tables: tables,
        discovered_at: new Date().toISOString(),
        metadata: {
          service_type: this.serviceType,
          total_tables: tables.length,
          total_estimated_rows: tables.reduce((sum: number, t: TableSchema) => sum + t.estimatedRows, 0),
          tables_with_timestamps: tables.filter((t: TableSchema) => t.hasTimestampColumn).length,
        }
      }, { onConflict: 'connection_id' });

    // Enviar a Data Ingestion
    await getDataIngestionQueue().add('ingest', {
      userId,
      sourceTable: 'discovered_schemas',
      sourceId: connectionId,
      content: `${this.serviceType} Schema Discovery:
- Tables found: ${tables.length}
- Tables with timestamps: ${tables.filter((t: TableSchema) => t.hasTimestampColumn).length}
- Top tables: ${tables.slice(0, 5).map((t: TableSchema) => `${t.tableName} (~${t.estimatedRows} rows)`).join(', ')}`,
      metadata: {
        ingestion_source: `${this.serviceType}_polling`,
        discovery: true,
      }
    });

    workerLogger.info({ userId, connectionId }, `✅ [${this.serviceType}] Discovery complete`);
  }

  /**
   * Initial load de una tabla
   */
  protected async handleInitialLoad(
    userId: string,
    connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>,
    job: Job<PollingJobData>
  ): Promise<void> {
    const { tableName, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;

    workerLogger.info({
      userId,
      connectionId,
      tableName,
    }, `📥 [${this.serviceType}] Starting initial load...`);

    let totalRows = 0;
    let lastValue: string | number | null = null;
    let batchNumber = 0;
    const BATCH_SIZE = 1000;

    while (true) {
      const result = await this.adapter.fetchRows({
        tableName,
        strategy,
        timestampColumn,
        sequenceColumn,
        lastValue,
        limit: BATCH_SIZE,
        customQuery,
      });

      if (result.rows.length === 0) break;

      batchNumber++;
      totalRows += result.rows.length;
      lastValue = result.lastValue;

      workerLogger.info({
        tableName,
        batch: batchNumber,
        rowsInBatch: result.rows.length,
        totalRows,
      }, `📦 [${this.serviceType}] Processing batch ${batchNumber}`);

      // Procesar filas
      await this.processRows(userId, connectionId, tableName, result.rows, true);

      // Actualizar progreso
      await job.updateProgress(Math.min(99, batchNumber * 10));

      if (!result.hasMore || result.rows.length < BATCH_SIZE) break;
    }

    // Guardar estado
    await this.updatePollingState({
      connectionId,
      tableName,
      lastPollAt: new Date().toISOString(),
      lastValue,
      strategy,
      rowsProcessed: totalRows,
      status: 'active',
    });

    // Marcar initial load como completado
    await supabaseAdmin
      .from('sync_configurations')
      .update({
        initial_load_completed: true,
        initial_load_at: new Date().toISOString(),
      })
      .eq('connection_id', connectionId)
      .eq('table_name', tableName);

    workerLogger.info({
      userId,
      connectionId,
      tableName,
      totalRows,
      batches: batchNumber,
    }, `✅ [${this.serviceType}] Initial load complete`);
  }

  /**
   * Poll incremental
   */
  protected async handleIncrementalPoll(
    userId: string,
    connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>
  ): Promise<void> {
    const { tableName, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;

    const previousState = await this.getPollingState(connectionId, tableName);
    const lastValue = previousState?.last_value || null;

    workerLogger.info({
      userId,
      tableName,
      lastValue,
      strategy,
    }, `🔄 [${this.serviceType}] Checking for changes...`);

    const result = await this.adapter.fetchRows({
      tableName,
      strategy,
      timestampColumn,
      sequenceColumn,
      lastValue,
      limit: 5000,
      customQuery,
    });

    if (result.rows.length === 0) {
      workerLogger.info({ tableName }, `😴 [${this.serviceType}] No changes detected`);
      await this.updatePollingState({
        connectionId,
        tableName,
        lastPollAt: new Date().toISOString(),
        lastValue,
        strategy,
        rowsProcessed: previousState?.rows_processed || 0,
        status: 'active',
      });
      return;
    }

    workerLogger.info({
      tableName,
      changesDetected: result.rows.length,
    }, `🆕 [${this.serviceType}] ${result.rows.length} changes detected`);

    // Procesar cambios
    await this.processRows(userId, connectionId, tableName, result.rows, false);

    // Actualizar estado
    await this.updatePollingState({
      connectionId,
      tableName,
      lastPollAt: new Date().toISOString(),
      lastValue: result.lastValue,
      strategy,
      rowsProcessed: (previousState?.rows_processed || 0) + result.rows.length,
      status: 'active',
    });

    workerLogger.info({
      tableName,
      processed: result.rows.length,
    }, `✅ [${this.serviceType}] Changes processed`);
  }

  /**
   * Procesa un batch de filas (persistence + ingestion)
   */
  protected async processRows(
    userId: string,
    connectionId: string,
    tableName: string,
    rows: Record<string, any>[],
    isInitialLoad: boolean
  ): Promise<void> {
    const persistenceTable = `${this.serviceType}_${tableName.toLowerCase()}`.replace(/[^a-z0-9_]/g, '_');

    for (const row of rows) {
      const rowId = this.adapter.getRowId(row, tableName);

      // Persistence
      await getPersistenceQueue().add('persist', {
        table: persistenceTable,
        record: {
          user_id: userId,
          connection_id: connectionId,
          source_table: tableName,
          row_id: rowId,
          row_data: row,
          synced_at: new Date().toISOString(),
        },
        upsertKeys: ['connection_id', 'source_table', 'row_id'],
      });

      // Data Ingestion
      await getDataIngestionQueue().add('ingest', {
        userId,
        sourceTable: persistenceTable,
        sourceId: rowId,
        content: this.generateRowMarkdown(tableName, row),
        metadata: {
          ingestion_source: `${this.serviceType}_polling`,
          connection_id: connectionId,
          table_name: tableName,
          is_initial_load: isInitialLoad,
        }
      });
    }
  }

  /**
   * Genera Markdown para una fila
   */
  protected generateRowMarkdown(tableName: string, row: Record<string, any>): string {
    const lines = [`## ${this.serviceType} - ${tableName}`];

    for (const [key, value] of Object.entries(row)) {
      if (value !== null && value !== undefined) {
        const displayValue = value instanceof Date
          ? value.toISOString()
          : typeof value === 'object'
            ? JSON.stringify(value).substring(0, 100)
            : String(value).substring(0, 200);
        lines.push(`- **${key}:** ${displayValue}`);
      }
    }

    return lines.join('\n');
  }

  // ============================================================================
  // WORKER LIFECYCLE
  // ============================================================================

  /**
   * Inicia el worker
   */
  public start(): Worker {
    this.worker = new Worker(
      this.queueName,
      async (job) => this.processJob(job),
      {
        connection: getRedisConnection(),
        concurrency: parseInt(process.env[`${this.serviceType.toUpperCase()}_POLLING_CONCURRENCY`] || '3', 10),
      }
    );

    this.worker.on('completed', (job) => {
      workerLogger.info({
        jobId: job.id,
        jobType: job.data.jobType,
      }, `✅ [${this.serviceType}] Job completed`);
    });

    this.worker.on('failed', (job, err) => {
      workerLogger.error({
        jobId: job?.id,
        error: err.message,
        jobType: job?.data.jobType,
      }, `❌ [${this.serviceType}] Job failed`);

      // Actualizar estado de error si es un poll
      if (job?.data.tableConfig?.tableName) {
        this.updatePollingState({
          connectionId: job.data.connectionId,
          tableName: job.data.tableConfig.tableName,
          status: 'error',
          errorMessage: err.message,
        }).catch(() => {});
      }
    });

    this.worker.on('error', (err) => {
      workerLogger.error({ err }, `[${this.serviceType}] Worker error`);
    });

    workerLogger.info(`🔄 [${this.serviceType}] Polling Worker started`);

    return this.worker;
  }

  /**
   * Detiene el worker
   */
  public async stop(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
      workerLogger.info(`🛑 [${this.serviceType}] Polling Worker stopped`);
    }
  }
}