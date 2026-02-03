// lib/workers/polling/base-polling-worker.ts
/**
 * Base Polling Worker (Abstract Class) - v2.0
 * 
 * Clase base que define el patrón para TODOS los polling workers.
 * Cada servicio (MySQL, PostgreSQL, Supabase, DynamoDB, etc.) extiende esta clase.
 * 
 * FILOSOFÍA:
 * - Cada servicio tiene su propio worker
 * - La lógica común está aquí
 * - Los servicios solo implementan la conexión y fetch
 * 
 * v2.0 CHANGES:
 * - Added full_sync and incremental_sync job types
 * - Added selected_tables filtering (user chooses which tables to learn)
 * - Discovery NO longer auto-syncs — waits for user selection
 * - Smart table profiling with statistics and sample data
 * 
 * STORAGE:
 * - Credentials: user_credentials.encrypted_data (AES-256-GCM)
 * - Tables & Selection: user_credentials.metadata.tables / selected_tables
 * - State: polling_states
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { getDataIngestionQueue, getPersistenceQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import crypto from 'crypto';

// ============================================================================
// CONSTANTS
// ============================================================================

const LIMITS = {
  MAX_TABLES: 50,
  MAX_RECENT_ROWS_PER_TABLE: 100,
  MAX_TOTAL_ROWS: 10_000,
  DATA_FRESHNESS_DAYS: 90,
  SAMPLE_ROWS: 5,
  INCREMENTAL_INTERVAL_HOURS: 6,
};

// ============================================================================
// TYPES
// ============================================================================

export type PollingStrategy = 'timestamp' | 'sequence' | 'hash' | 'cdc' | 'full_scan';

export interface PollingJobData {
  userId: string;
  connectionId?: string;   // Legacy field name
  credentialId?: string;   // New field name (from connect route)
  jobType: 'discovery' | 'full_sync' | 'incremental_sync' | 'initial_load' | 'incremental_poll' | 'test_connection' | 'cleanup';
  serviceType?: string;
  triggeredAt?: string;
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

  // ==========================================================================
  // OPTIONAL METHODS (with default implementations)
  // Adapters can override these for better performance/accuracy
  // ==========================================================================

  /**
   * Gets row count for a table. Default uses fetchRows with limit 0.
   */
  async getRowCount(tableName: string, schema?: string): Promise<number> {
    // Default: discover tables and find this one
    const tables = await this.discoverTables();
    const table = tables.find(t => t.tableName === tableName);
    return table?.estimatedRows || 0;
  }

  /**
   * Gets sample rows from a table. Default uses fetchRows.
   */
  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const result = await this.fetchRows({
      tableName,
      schema,
      strategy: 'full_scan',
      limit,
    });
    return result.rows;
  }

  /**
   * Fetches recent rows based on timestamp column.
   */
  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    const result = await this.fetchRows({
      tableName: config.tableName,
      schema: config.schema,
      strategy: config.timestampColumn ? 'timestamp' : 'full_scan',
      timestampColumn: config.timestampColumn,
      lastValue: config.freshnessDate,
      limit: config.limit,
    });
    return result.rows;
  }

  /**
   * Gets table aggregations/statistics. Default returns basic info.
   * Override in specific adapters for SQL-based aggregations.
   */
  async getTableAggregations(
    tableName: string,
    columns: TableSchema['columns'],
    schema?: string
  ): Promise<string> {
    // Default implementation - just row count
    const rowCount = await this.getRowCount(tableName, schema);
    return `**Total Rows:** ${rowCount.toLocaleString()}`;
  }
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
   * Decrypts AES-256-GCM encrypted credentials
   */
  private decryptCredentials(encryptedData: any): Record<string, any> {
    if (!encryptedData || !encryptedData.data) {
      throw new Error('Invalid encrypted data format');
    }
    const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || 'default-dev-key-32-chars-long!!';
    const keyBuffer = crypto.scryptSync(key, 'salt', 32);
    const iv = Buffer.from(encryptedData.iv, 'hex');
    const authTag = Buffer.from(encryptedData.authTag, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(encryptedData.data, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return JSON.parse(decrypted);
  }

  /**
   * Obtiene y desencripta las credenciales desde user_credentials
   */
  protected async getCredentials(
    userId: string,
    credentialId: string
  ): Promise<ConnectionCredentials | null> {
    const { data, error } = await supabaseAdmin
      .from('user_credentials')
      .select('encrypted_data, metadata')
      .eq('id', credentialId)
      .eq('user_id', userId)
      .single();

    if (error || !data) {
      workerLogger.error({ userId, credentialId, error }, `[${this.serviceType}] Credential not found`);
      return null;
    }

    try {
      return this.decryptCredentials(data.encrypted_data);
    } catch (decryptErr: any) {
      workerLogger.error({ credentialId, error: decryptErr.message }, `[${this.serviceType}] Failed to decrypt credentials`);
      return null;
    }
  }

  /**
   * Gets credential metadata
   */
  protected async getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
    const { data } = await supabaseAdmin
      .from('user_credentials')
      .select('metadata')
      .eq('id', credentialId)
      .single();
    return data?.metadata || null;
  }

  /**
   * Updates credential metadata (merges with existing)
   */
  protected async updateCredentialMetadata(
    credentialId: string,
    updates: Record<string, any>
  ): Promise<void> {
    const { data: current } = await supabaseAdmin
      .from('user_credentials')
      .select('metadata')
      .eq('id', credentialId)
      .single();

    const newMetadata = {
      ...(current?.metadata || {}),
      ...updates,
    };

    await supabaseAdmin
      .from('user_credentials')
      .update({
        metadata: newMetadata,
        updated_at: new Date().toISOString(),
      })
      .eq('id', credentialId);
  }

  // ============================================================================
  // STABLE SOURCE IDS (no credentialId dependency for deduplication)
  // ============================================================================

  protected stableSourceId(userId: string, docType: 'schema' | 'profile', tableName?: string): string {
    if (docType === 'schema') return `${this.serviceType}:${userId}:schema`;
    return `${this.serviceType}:${userId}:profile:${tableName}`;
  }

  protected stableSourceTable(docType: 'schema' | 'profile', tableName?: string): string {
    if (docType === 'schema') return `${this.serviceType}_schema`;
    return `${this.serviceType}_profile_${tableName!.toLowerCase()}`;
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
  // JOB HANDLERS - MAIN DISPATCHER
  // ============================================================================

  /**
   * Handler principal del job
   */
  protected async processJob(job: Job<PollingJobData>): Promise<void> {
    const { userId, jobType, tableConfig } = job.data;
    const connectionId = job.data.credentialId || job.data.connectionId;

    if (!connectionId) {
      throw new Error('Missing credentialId/connectionId in job data');
    }

    workerLogger.info({
      userId, connectionId, jobType,
      table: tableConfig?.tableName,
      service: this.serviceType,
    }, `🔄 [${this.serviceType}] Starting ${jobType} job`);

    // Cleanup doesn't need DB connection
    if (jobType === 'cleanup') {
      await this.handleCleanup(userId, connectionId);
      return;
    }

    // Get credentials
    const credentials = await this.getCredentials(userId, connectionId);
    if (!credentials) {
      throw new Error('Connection credentials not found');
    }

    // Get metadata for full_sync/incremental_sync
    const metadata = await this.getCredentialMetadata(connectionId);

    try {
      await this.adapter.connect(credentials);
      await this.updateCredentialMetadata(connectionId, { status: 'verified' });

      switch (jobType) {
        case 'test_connection':
          await this.handleTestConnection(userId, connectionId);
          break;

        case 'discovery':
          await this.handleDiscovery(userId, connectionId);
          break;

        case 'full_sync':
          await this.handleFullSync(userId, connectionId, metadata, job);
          break;

        case 'incremental_sync':
          await this.handleIncrementalSync(userId, connectionId, metadata, job);
          break;

        // Legacy job types (for backwards compatibility)
        case 'initial_load':
          if (!tableConfig) throw new Error('tableConfig required for initial_load');
          await this.handleInitialLoad(userId, connectionId, tableConfig, job);
          break;

        case 'incremental_poll':
          if (!tableConfig) throw new Error('tableConfig required for incremental_poll');
          await this.handleIncrementalPoll(userId, connectionId, tableConfig);
          break;

        default:
          workerLogger.warn({ jobType }, `[${this.serviceType}] Unknown job type`);
      }

    } catch (err: any) {
      await this.updateCredentialMetadata(connectionId, {
        status: 'error',
        error: err.message?.substring(0, 200),
      });
      throw err;
    } finally {
      await this.adapter.disconnect();
    }
  }

  // ============================================================================
  // DISCOVERY - Finds tables, saves to metadata, WAITS for user selection
  // ============================================================================

  protected async handleDiscovery(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId, connectionId }, `🔍 [${this.serviceType}] Starting discovery...`);

    const tables = await this.adapter.discoverTables();

    workerLogger.info({
      userId, connectionId, tablesFound: tables.length,
    }, `📊 [${this.serviceType}] Discovery complete`);

    // Save tables to credential metadata
    await this.updateCredentialMetadata(connectionId, {
      status: 'verified',
      discovered_at: new Date().toISOString(),
      tables_count: tables.length,
      total_estimated_rows: tables.reduce((sum, t) => sum + t.estimatedRows, 0),
      tables: tables.map(t => ({
        name: t.tableName,
        schema: t.schema,
        rows: t.estimatedRows,
        has_timestamp: t.hasTimestampColumn,
        timestamp_column: t.suggestedTimestampColumn,
        columns_count: t.columns.length,
      })),
    });

    // ⛔ NO auto-enqueue full_sync
    // User must select tables first via PUT /api/integrations/[service]/tables
    // That endpoint saves selected_tables and enqueues full_sync
    workerLogger.info({ userId, tablesFound: tables.length },
      `📋 [${this.serviceType}] Discovery complete. Waiting for user to select tables.`);
  }

  // ============================================================================
  // FULL SYNC - Profiles ONLY user-selected tables
  // ============================================================================

  protected async handleFullSync(
    userId: string,
    connectionId: string,
    metadata: Record<string, any> | null,
    job: Job<PollingJobData>
  ): Promise<void> {
    const allTables = metadata?.tables || [];
    const selectedTables: string[] = metadata?.selected_tables || [];
    const syncConfig: Record<string, any> = metadata?.sync_config || {};

    // ── FILTER: Only sync user-selected tables ──
    if (selectedTables.length === 0) {
      workerLogger.info({ userId },
        `⏸️ [${this.serviceType}] No tables selected by user. Skipping sync.`);
      return;
    }

    const tablesToSync = allTables.filter((t: any) => selectedTables.includes(t.name));
    if (tablesToSync.length === 0) {
      workerLogger.info({ userId },
        `⏸️ [${this.serviceType}] Selected tables not found in discovery. Skipping sync.`);
      return;
    }

    workerLogger.info({ userId, tablesCount: tablesToSync.length, selected: selectedTables },
      `📦 [${this.serviceType}] Smart sync — ${tablesToSync.length} selected tables...`);

    const freshnessDate = new Date();
    freshnessDate.setDate(freshnessDate.getDate() - LIMITS.DATA_FRESHNESS_DAYS);
    const freshnessDateStr = freshnessDate.toISOString().split('T')[0];

    let tablesProcessed = 0;
    let tablesFailed = 0;
    let totalDocuments = 0;
    let totalRowsIngested = 0;
    let globalRowBudget = LIMITS.MAX_TOTAL_ROWS;

    // Get full table info for columns
    const fullTables = await this.adapter.discoverTables();
    const tableMap = new Map(fullTables.map(t => [t.tableName, t]));

    for (const tableMeta of tablesToSync) {
      if (globalRowBudget <= 0) break;

      const tableInfo = tableMap.get(tableMeta.name);
      if (!tableInfo) continue;

      // Per-table row limit from user's sync config
      const tableRowLimit = syncConfig[tableMeta.name]?.rowLimit || LIMITS.MAX_RECENT_ROWS_PER_TABLE;

      try {
        workerLogger.info({ tableName: tableMeta.name }, `📊 [${this.serviceType}] Profiling ${tableMeta.name}...`);

        const totalRows = await this.adapter.getRowCount(tableInfo.tableName, tableInfo.schema);

        // Aggregations
        let aggregations = '';
        if (syncConfig[tableMeta.name]?.includeAggregations !== false) {
          try {
            aggregations = await this.adapter.getTableAggregations(
              tableInfo.tableName, tableInfo.columns, tableInfo.schema
            );
          } catch (err: any) {
            aggregations = `(Aggregation failed: ${err.message?.substring(0, 100)})`;
          }
        }

        // Sample rows
        const sampleRows = syncConfig[tableMeta.name]?.includeSampleRows !== false
          ? await this.adapter.getSampleRows(tableInfo.tableName, tableInfo.schema, LIMITS.SAMPLE_ROWS)
          : [];

        // Recent rows
        const rowBudgetForTable = Math.min(tableRowLimit, globalRowBudget);
        const recentRows = await this.adapter.fetchRecentRows({
          tableName: tableInfo.tableName,
          schema: tableInfo.schema,
          limit: rowBudgetForTable,
          timestampColumn: tableInfo.suggestedTimestampColumn,
          freshnessDate: tableInfo.hasTimestampColumn ? freshnessDateStr : undefined,
        });

        globalRowBudget -= recentRows.length;
        totalRowsIngested += recentRows.length;

        // Generate profile document
        const profileDoc = this.generateTableProfile(
          tableInfo.tableName, tableInfo.schema, tableInfo.columns,
          aggregations, sampleRows, recentRows, totalRows
        );

        // Send to data ingestion
        await getDataIngestionQueue().add('ingest', {
          userId,
          sourceTable: this.stableSourceTable('profile', tableInfo.tableName),
          sourceId: this.stableSourceId(userId, 'profile', tableInfo.tableName),
          content: profileDoc,
          metadata: {
            ingestion_source: `${this.serviceType}_polling`,
            job_type: 'table_profile',
            table_name: tableInfo.tableName,
            total_rows: totalRows,
            recent_rows_ingested: recentRows.length,
          },
        });

        totalDocuments++;
        tablesProcessed++;
        await job.updateProgress(Math.floor((tablesProcessed / tablesToSync.length) * 100));

      } catch (err: any) {
        tablesFailed++;
        workerLogger.error({
          tableName: tableInfo.tableName,
          error: err.message?.substring(0, 200),
        }, `❌ [${this.serviceType}] Failed to profile table`);
      }
    }

    // Update metadata with sync stats
    await this.updateCredentialMetadata(connectionId, {
      last_full_sync: new Date().toISOString(),
      last_sync_stats: {
        strategy: 'smart_profile',
        tables_processed: tablesProcessed,
        tables_failed: tablesFailed,
        documents_generated: totalDocuments,
        rows_ingested: totalRowsIngested,
        freshness_window_days: LIMITS.DATA_FRESHNESS_DAYS,
      },
    });

    // Schedule next incremental sync
    await this.scheduleNextIncrementalSync(job.data);

    workerLogger.info({ userId, tablesProcessed, totalDocuments, totalRowsIngested },
      `✅ [${this.serviceType}] Smart sync complete`);
  }

  // ============================================================================
  // INCREMENTAL SYNC - Only syncs tables with timestamp columns
  // ============================================================================

  protected async handleIncrementalSync(
    userId: string,
    connectionId: string,
    metadata: Record<string, any> | null,
    job: Job<PollingJobData>
  ): Promise<void> {
    const tables = metadata?.tables || [];
    const selectedTables: string[] = metadata?.selected_tables || [];
    const lastSync = metadata?.last_incremental_sync || metadata?.last_full_sync;

    if (!lastSync) {
      // No previous sync, do full sync instead
      return this.handleFullSync(userId, connectionId, metadata, job);
    }

    // Only sync selected tables that have timestamps
    const tablesWithTimestamp = tables.filter((t: any) =>
      t.has_timestamp && t.timestamp_column && selectedTables.includes(t.name)
    );

    if (tablesWithTimestamp.length === 0) {
      // No incremental-capable tables, do full sync
      return this.handleFullSync(userId, connectionId, metadata, job);
    }

    workerLogger.info({ userId, tablesCount: tablesWithTimestamp.length },
      `🔄 [${this.serviceType}] Incremental sync — ${tablesWithTimestamp.length} tables with timestamps...`);

    let totalChanges = 0;
    const fullTables = await this.adapter.discoverTables();
    const tableMap = new Map(fullTables.map(t => [t.tableName, t]));

    for (const tableMeta of tablesWithTimestamp) {
      try {
        const tableInfo = tableMap.get(tableMeta.name);
        if (!tableInfo) continue;

        const recentRows = await this.adapter.fetchRecentRows({
          tableName: tableMeta.name,
          schema: tableInfo.schema,
          limit: LIMITS.MAX_RECENT_ROWS_PER_TABLE,
          timestampColumn: tableMeta.timestamp_column,
          freshnessDate: lastSync.split('T')[0],
        });

        if (recentRows.length > 0) {
          workerLogger.info({ tableName: tableMeta.name, changes: recentRows.length },
            `🆕 [${this.serviceType}] ${recentRows.length} changes in ${tableMeta.name}`);

          const totalRows = await this.adapter.getRowCount(tableMeta.name, tableInfo.schema);

          let aggregations = '';
          try {
            aggregations = await this.adapter.getTableAggregations(
              tableMeta.name, tableInfo.columns, tableInfo.schema
            );
          } catch { aggregations = '(Unavailable)'; }

          const sampleRows = await this.adapter.getSampleRows(tableMeta.name, tableInfo.schema, LIMITS.SAMPLE_ROWS);

          const profileDoc = this.generateTableProfile(
            tableMeta.name, tableInfo.schema, tableInfo.columns,
            aggregations, sampleRows, recentRows, totalRows
          );

          await getDataIngestionQueue().add('ingest', {
            userId,
            sourceTable: this.stableSourceTable('profile', tableMeta.name),
            sourceId: this.stableSourceId(userId, 'profile', tableMeta.name),
            content: profileDoc,
            metadata: {
              ingestion_source: `${this.serviceType}_polling`,
              job_type: 'incremental_profile',
              table_name: tableMeta.name,
              changes: recentRows.length,
            },
          });

          totalChanges += recentRows.length;
        }
      } catch (err: any) {
        workerLogger.error({
          tableName: tableMeta.name,
          error: err.message?.substring(0, 200),
        }, `❌ [${this.serviceType}] Incremental sync failed for table`);
      }
    }

    await this.updateCredentialMetadata(connectionId, {
      last_incremental_sync: new Date().toISOString(),
      last_incremental_changes: totalChanges,
    });

    await this.scheduleNextIncrementalSync(job.data);

    workerLogger.info({ userId, totalChanges },
      `✅ [${this.serviceType}] Incremental sync complete — ${totalChanges} changes`);
  }

  // ============================================================================
  // CLEANUP - Removes data_signals when user disconnects
  // ============================================================================

  protected async handleCleanup(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId }, `🧹 [${this.serviceType}] Cleaning up data_signals...`);

    const { data: signals } = await supabaseAdmin
      .from('data_signals')
      .select('id')
      .eq('user_id', userId)
      .like('source_id', `${this.serviceType}:${userId}:%`);

    if (signals && signals.length > 0) {
      for (let i = 0; i < signals.length; i += 100) {
        const batch = signals.slice(i, i + 100).map(s => s.id);
        await supabaseAdmin.from('data_signals').delete().in('id', batch);
      }
      workerLogger.info({ userId, deleted: signals.length },
        `✅ [${this.serviceType}] Cleaned up ${signals.length} data_signals`);
    }
  }

  // ============================================================================
  // SCHEDULING
  // ============================================================================

  protected async scheduleNextIncrementalSync(jobData: PollingJobData): Promise<void> {
    const delayMs = LIMITS.INCREMENTAL_INTERVAL_HOURS * 60 * 60 * 1000;
    const connectionId = jobData.credentialId || jobData.connectionId;
    const jobId = `${this.serviceType}-incremental-${connectionId}`;

    try {
      const queue = new Queue(this.queueName, { connection: getRedisConnection() });
      await queue.add(jobId, {
        ...jobData,
        jobType: 'incremental_sync',
        triggeredAt: new Date(Date.now() + delayMs).toISOString(),
      }, {
        delay: delayMs,
        jobId,
        priority: 3,
        removeOnComplete: true,
      });

      workerLogger.info({
        nextSync: new Date(Date.now() + delayMs).toISOString(),
      }, `⏰ [${this.serviceType}] Next incremental sync scheduled`);
    } catch (err: any) {
      if (!err.message?.includes('already exists')) {
        workerLogger.warn({ error: err.message },
          `⚠️ [${this.serviceType}] Failed to schedule incremental sync`);
      }
    }
  }

  // ============================================================================
  // DOCUMENT GENERATION
  // ============================================================================

  protected generateTableProfile(
    tableName: string,
    schema: string,
    columns: TableSchema['columns'],
    aggregations: string,
    sampleRows: Record<string, any>[],
    recentRows: Record<string, any>[],
    totalRows: number
  ): string {
    const lines = [
      `# Table Profile: ${tableName}`,
      ``,
      `**Schema:** ${schema}`,
      `**Total Rows:** ${totalRows.toLocaleString()}`,
      `**Columns:** ${columns.length}`,
      `**Profiled At:** ${new Date().toISOString()}`,
      ``,
      `## Statistics`,
      aggregations,
    ];

    if (sampleRows.length > 0) {
      lines.push(``, `## Sample Data (${sampleRows.length} rows)`);
      for (let i = 0; i < sampleRows.length; i++) {
        lines.push(`**Row ${i + 1}:**`);
        for (const [key, value] of Object.entries(sampleRows[i])) {
          if (value != null) {
            lines.push(`- ${key}: ${String(value).substring(0, 150)}`);
          }
        }
      }
    }

    if (recentRows.length > 0) {
      lines.push(``, `## Most Recent Data (${recentRows.length} rows)`);
      for (let i = 0; i < Math.min(recentRows.length, 20); i++) {
        lines.push(`**Row ${i + 1}:**`);
        for (const [key, value] of Object.entries(recentRows[i])) {
          if (value != null) {
            lines.push(`- ${key}: ${String(value).substring(0, 150)}`);
          }
        }
      }
      if (recentRows.length > 20) {
        lines.push(`_(... and ${recentRows.length - 20} more recent rows)_`);
      }
    }

    return lines.join('\n');
  }

  // ============================================================================
  // LEGACY HANDLERS (for backwards compatibility)
  // ============================================================================

  protected async handleTestConnection(userId: string, connectionId: string): Promise<void> {
    const isConnected = await this.adapter.testConnection();

    await this.updateCredentialMetadata(connectionId, {
      last_test_result: isConnected,
      last_tested_at: new Date().toISOString(),
      status: isConnected ? 'active' : 'error',
    });

    workerLogger.info({ userId, connectionId, isConnected },
      `🔌 [${this.serviceType}] Connection test: ${isConnected ? 'SUCCESS' : 'FAILED'}`);
  }

  protected async handleInitialLoad(
    userId: string,
    connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>,
    job: Job<PollingJobData>
  ): Promise<void> {
    const { tableName, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;

    workerLogger.info({ userId, connectionId, tableName },
      `📥 [${this.serviceType}] Starting initial load...`);

    let totalRows = 0;
    let lastValue: string | number | null = null;
    let batchNumber = 0;
    const BATCH_SIZE = 1000;

    while (true) {
      const result = await this.adapter.fetchRows({
        tableName, strategy, timestampColumn, sequenceColumn,
        lastValue, limit: BATCH_SIZE, customQuery,
      });

      if (result.rows.length === 0) break;

      batchNumber++;
      totalRows += result.rows.length;
      lastValue = result.lastValue;

      await this.processRows(userId, connectionId, tableName, result.rows, true);
      await job.updateProgress(Math.min(99, batchNumber * 10));

      if (!result.hasMore || result.rows.length < BATCH_SIZE) break;
    }

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue, strategy,
      rowsProcessed: totalRows,
      status: 'active',
    });

    workerLogger.info({ userId, connectionId, tableName, totalRows, batches: batchNumber },
      `✅ [${this.serviceType}] Initial load complete`);
  }

  protected async handleIncrementalPoll(
    userId: string,
    connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>
  ): Promise<void> {
    const { tableName, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;

    const previousState = await this.getPollingState(connectionId, tableName);
    const lastValue = previousState?.last_value || null;

    const result = await this.adapter.fetchRows({
      tableName, strategy, timestampColumn, sequenceColumn,
      lastValue, limit: 5000, customQuery,
    });

    if (result.rows.length === 0) {
      workerLogger.info({ tableName }, `😴 [${this.serviceType}] No changes detected`);
      return;
    }

    workerLogger.info({ tableName, changesDetected: result.rows.length },
      `🆕 [${this.serviceType}] ${result.rows.length} changes detected`);

    await this.processRows(userId, connectionId, tableName, result.rows, false);

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue: result.lastValue, strategy,
      rowsProcessed: (previousState?.rows_processed || 0) + result.rows.length,
      status: 'active',
    });
  }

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
      workerLogger.info({ jobId: job.id, jobType: job.data.jobType },
        `✅ [${this.serviceType}] Job completed`);
    });

    this.worker.on('failed', (job, err) => {
      workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType },
        `❌ [${this.serviceType}] Job failed`);

      if (job?.data.tableConfig?.tableName) {
        const connId = job.data.credentialId || job.data.connectionId;
        if (connId) {
          this.updatePollingState({
            connectionId: connId,
            tableName: job.data.tableConfig.tableName,
            status: 'error',
            errorMessage: err.message,
          }).catch(() => {});
        }
      }
    });

    this.worker.on('error', (err) => {
      workerLogger.error({ err }, `[${this.serviceType}] Worker error`);
    });

    workerLogger.info(`🔄 [${this.serviceType}] Polling Worker started`);
    return this.worker;
  }

  public async stop(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
      workerLogger.info(`🛑 [${this.serviceType}] Polling Worker stopped`);
    }
  }
}