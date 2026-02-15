// lib/workers/polling/base-polling-worker.ts
/**
 * Base Polling Worker (Abstract Class) - v6.0 — DATASETS PARADIGM
 *
 * v6.0 CHANGES:
 * - REPLACED data_signals persistence with DatasetWriter (datasets + dataset_rows)
 * - REMOVED: buildDataSignal(), persistToDataSignals(), batchUpsertDataSignals()
 * - REMOVED: stableSourceId(), stableSourceTable(), generateTableProfile()
 * - REMOVED: workerDb.upsertDataSignal, workerDb.batchUpsertDataSignals imports
 * - ADDED: DatasetWriter integration in handleFullSync, handleIncrementalSync,
 *          handleInitialLoad, handleIncrementalPoll, handleCleanup
 * - NOW writes ACTUAL ROW DATA (JSONB) to dataset_rows, not markdown profiles
 * - Schema auto-detected from table columns → datasets.schema
 * - Each selected table = one dataset = one project_file (type='dataset')
 *
 * ARCHITECTURE:
 * ┌────────────────────────────────────────────────────────────────────┐
 * │ v5: Fetch rows → generate markdown → data_signals (flat, mixed)   │
 * │ v6: Fetch rows → DatasetWriter → datasets + dataset_rows (clean)  │
 * └────────────────────────────────────────────────────────────────────┘
 *
 * UNCHANGED:
 * - Polling scheduler integration (scheduleNextSync / next_sync_at)
 * - Adaptive backoff
 * - Credential management (workerDb direct pg)
 * - Polling state management
 * - Discovery (saves to credential metadata, no datasets)
 * - Individual workers (oracle, mysql, etc.) inherit without changes
 * - Box worker inherits without changes
 *
 * DATASET FLOW:
 * 1. User connects source → credential in user_credentials
 * 2. Discovery → tables saved to credential metadata
 * 3. User selects tables + output folder → metadata updated
 * 4. Full sync:
 *    a. DatasetWriter reads output_folder from metadata
 *    b. For each table: fetch rows → writer.writeDataset()
 *    c. Each table becomes a dataset (project_file type='dataset')
 *    d. Rows stored in dataset_rows, schema in datasets.schema
 * 5. Incremental sync: same, but only tables with changes
 * 6. Schedule polling → adaptive interval
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { scheduleNextSync } from '@/lib/workers/polling/polling-scheduler';
import { DatasetWriter, ColumnSchema } from '@/lib/workers/polling/dataset-writer';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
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
};

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 30,
  MIN_INTERVAL_MINUTES: 10,
  MAX_INTERVAL_MINUTES: 360,
  BACKOFF_THRESHOLD: 3,
  SPEEDUP_THRESHOLD: 2,
  BACKOFF_MULTIPLIER: 1.5,
  SPEEDUP_DIVISOR: 1.5,
};

// ============================================================================
// TYPES
// ============================================================================

export type PollingStrategy = 'timestamp' | 'sequence' | 'hash' | 'cdc' | 'full_scan';

export interface PollingJobData {
  userId: string;
  connectionId?: string;
  credentialId?: string;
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

export interface TableMetadata {
  name: string;
  schema: string;
  rows: number;
  has_timestamp: boolean;
  timestamp_column?: string;
  columns_count: number;
  columns?: Array<{
    name: string;
    type: string;
    nullable: boolean;
    isPrimaryKey: boolean;
  }>;
}

export interface SyncStreak {
  type: 'no_changes' | 'with_changes' | 'none';
  count: number;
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
// ADAPTIVE BACKOFF HELPER
// ============================================================================

export function computeAdaptiveInterval(
  currentMinutes: number,
  hadChanges: boolean,
  streak: SyncStreak
): { intervalMinutes: number; streak: SyncStreak } {
  const samePattern = hadChanges
    ? streak.type === 'with_changes'
    : streak.type === 'no_changes';

  const newStreak: SyncStreak = {
    type: hadChanges ? 'with_changes' : 'no_changes',
    count: samePattern ? streak.count + 1 : 1,
  };

  let newInterval = currentMinutes;

  if (newStreak.type === 'no_changes' &&
      newStreak.count >= ADAPTIVE.BACKOFF_THRESHOLD &&
      newStreak.count % ADAPTIVE.BACKOFF_THRESHOLD === 0) {
    newInterval = Math.min(
      Math.round(currentMinutes * ADAPTIVE.BACKOFF_MULTIPLIER),
      ADAPTIVE.MAX_INTERVAL_MINUTES
    );
  }

  if (newStreak.type === 'with_changes' &&
      newStreak.count >= ADAPTIVE.SPEEDUP_THRESHOLD &&
      newStreak.count % ADAPTIVE.SPEEDUP_THRESHOLD === 0) {
    newInterval = Math.max(
      Math.round(currentMinutes / ADAPTIVE.SPEEDUP_DIVISOR),
      ADAPTIVE.MIN_INTERVAL_MINUTES
    );
  }

  return { intervalMinutes: newInterval, streak: newStreak };
}

// ============================================================================
// ABSTRACT DATABASE ADAPTER
// ============================================================================

export abstract class BaseDatabaseAdapter {
  protected credentials: ConnectionCredentials | null = null;

  abstract get serviceName(): string;
  abstract connect(credentials: ConnectionCredentials): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract testConnection(): Promise<boolean>;
  abstract discoverTables(): Promise<TableSchema[]>;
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
  abstract getRowId(row: Record<string, any>, tableName: string): string;

  async hasChangesSince(
    _tableName: string, _schema?: string, _timestampColumn?: string, _lastSync?: string
  ): Promise<boolean> {
    return true;
  }

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    const tables = await this.discoverTables();
    const table = tables.find(t => t.tableName === tableName);
    return table?.estimatedRows || 0;
  }

  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const result = await this.fetchRows({ tableName, schema, strategy: 'full_scan', limit });
    return result.rows;
  }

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

  async getTableAggregations(
    tableName: string, columns: TableSchema['columns'], schema?: string
  ): Promise<string> {
    const rowCount = await this.getRowCount(tableName, schema);
    return `Total Rows: ${rowCount.toLocaleString()}`;
  }
}

// ============================================================================
// BASE POLLING WORKER
// ============================================================================

export abstract class BasePollingWorker {
  protected worker: Worker | null = null;
  protected adapter: BaseDatabaseAdapter;

  abstract get queueName(): string;
  abstract get serviceType(): string;
  abstract createAdapter(): BaseDatabaseAdapter;

  constructor() {
    this.adapter = this.createAdapter();
  }

  // ============================================================================
  // CREDENTIAL MANAGEMENT (v5.0: workerDb — unchanged)
  // ============================================================================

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

  protected async getCredentials(
    userId: string, credentialId: string
  ): Promise<ConnectionCredentials | null> {
    const row = await workerDb.getCredential(credentialId, userId);
    if (!row) {
      workerLogger.error({ userId, credentialId }, `[${this.serviceType}] Credential not found`);
      return null;
    }
    try {
      return this.decryptCredentials(row.encrypted_data);
    } catch (decryptErr: any) {
      workerLogger.error({ credentialId, error: decryptErr.message }, `[${this.serviceType}] Failed to decrypt`);
      return null;
    }
  }

  protected async getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
    return workerDb.getCredentialMetadata(credentialId);
  }

  protected async updateCredentialMetadata(
    credentialId: string, updates: Record<string, any>
  ): Promise<void> {
    await workerDb.updateCredentialMetadata(credentialId, updates);
  }

  // ============================================================================
  // SCHEMA HELPER — convert table columns to ColumnSchema for DatasetWriter
  // ============================================================================

  protected columnsToSchema(columns: TableSchema['columns']): ColumnSchema[] {
    return columns.map(c => ({
      name: c.name,
      type: c.type,
      nullable: c.nullable,
    }));
  }

  // ============================================================================
  // POLLING STATE MANAGEMENT (unchanged)
  // ============================================================================

  protected async getPollingState(connectionId: string, tableName: string) {
    return workerDb.getPollingState(connectionId, tableName);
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
    await workerDb.upsertPollingState({
      connection_id: state.connectionId,
      table_name: state.tableName,
      last_poll_at: state.lastPollAt || new Date().toISOString(),
      last_value: state.lastValue !== undefined ? String(state.lastValue) : null,
      strategy: state.strategy,
      rows_processed: state.rowsProcessed,
      status: state.status || 'active',
      error_message: state.errorMessage,
    });
  }

  // ============================================================================
  // METADATA HELPERS
  // ============================================================================

  private tablesToMetadata(tables: TableSchema[]): TableMetadata[] {
    return tables.map(t => ({
      name: t.tableName,
      schema: t.schema,
      rows: t.estimatedRows,
      has_timestamp: t.hasTimestampColumn,
      timestamp_column: t.suggestedTimestampColumn,
      columns_count: t.columns.length,
      columns: t.columns,
    }));
  }

  // ============================================================================
  // JOB HANDLERS - MAIN DISPATCHER
  // ============================================================================

  protected async processJob(job: Job<PollingJobData>): Promise<void> {
    const { userId, jobType, tableConfig } = job.data;
    const connectionId = job.data.credentialId || job.data.connectionId;

    if (!connectionId) {
      throw new Error('Missing credentialId/connectionId in job data');
    }

    workerLogger.info({
      userId, connectionId, jobType,
      table: tableConfig?.tableName, service: this.serviceType,
    }, `🔄 [${this.serviceType}] Starting ${jobType} job`);

    if (jobType === 'cleanup') {
      await this.handleCleanup(userId, connectionId);
      return;
    }

    const credentials = await this.getCredentials(userId, connectionId);
    if (!credentials) {
      throw new Error('Connection credentials not found');
    }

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
          await this.handleFullSync(userId, connectionId, job);
          break;
        case 'incremental_sync':
          await this.handleIncrementalSync(userId, connectionId, job);
          break;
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
        status: 'error', error: err.message?.substring(0, 200),
      });
      throw err;
    } finally {
      await this.adapter.disconnect();
    }
  }

  // ============================================================================
  // DISCOVERY (unchanged — no datasets, just metadata)
  // ============================================================================

  protected async handleDiscovery(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId, connectionId }, `🔍 [${this.serviceType}] Starting discovery...`);

    const tables = await this.adapter.discoverTables();

    await this.updateCredentialMetadata(connectionId, {
      status: 'verified',
      discovered_at: new Date().toISOString(),
      tables_count: tables.length,
      total_estimated_rows: tables.reduce((sum, t) => sum + t.estimatedRows, 0),
      tables: this.tablesToMetadata(tables),
    });

    workerLogger.info({ userId, tablesFound: tables.length },
      `📋 [${this.serviceType}] Discovery complete`);
  }

  // ============================================================================
  // FULL SYNC (v6.0: DatasetWriter replaces data_signals)
  // ============================================================================

  protected async handleFullSync(
    userId: string, connectionId: string, job: Job<PollingJobData>
  ): Promise<void> {
    const metadata = await this.getCredentialMetadata(connectionId);
    const allTables: TableMetadata[] = metadata?.tables || [];
    const selectedTables: string[] = metadata?.selected_tables || [];
    const syncConfig: Record<string, any> = metadata?.sync_config || {};

    if (selectedTables.length === 0) {
      workerLogger.info({ userId }, `⏸️ [${this.serviceType}] No tables selected. Skipping.`);
      return;
    }

    const tablesToSync = allTables.filter(t => selectedTables.includes(t.name));
    if (tablesToSync.length === 0) {
      workerLogger.info({ userId }, `⏸️ [${this.serviceType}] Selected tables not found. Skipping.`);
      return;
    }

    // ── v6.0: Initialize DatasetWriter ──
    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    await writer.init(metadata);

    if (!writer.hasOutputFolder) {
      workerLogger.warn({ userId },
        `⚠️ [${this.serviceType}] No output folder configured. Data won't be persisted to datasets.`);
    }

    workerLogger.info({ userId, tablesCount: tablesToSync.length, selected: selectedTables },
      `📦 [${this.serviceType}] Full sync — ${tablesToSync.length} tables...`);

    const freshnessDate = new Date();
    freshnessDate.setDate(freshnessDate.getDate() - LIMITS.DATA_FRESHNESS_DAYS);
    const freshnessDateStr = freshnessDate.toISOString().split('T')[0];

    let tablesProcessed = 0;
    let tablesFailed = 0;
    let totalRowsIngested = 0;
    let globalRowBudget = LIMITS.MAX_TOTAL_ROWS;

    // Refresh full table info (columns, etc.)
    const fullTables = await this.adapter.discoverTables();
    const tableMap = new Map(fullTables.map(t => [t.tableName, t]));

    for (const tableMeta of tablesToSync) {
      if (globalRowBudget <= 0) break;

      const tableInfo = tableMap.get(tableMeta.name);
      if (!tableInfo) continue;

      const tableRowLimit = syncConfig[tableMeta.name]?.rowLimit || LIMITS.MAX_RECENT_ROWS_PER_TABLE;

      try {
        workerLogger.info({ tableName: tableMeta.name },
          `📊 [${this.serviceType}] Syncing ${tableMeta.name}...`);

        const rowBudgetForTable = Math.min(tableRowLimit, globalRowBudget);

        // Fetch actual rows
        const recentRows = await this.adapter.fetchRecentRows({
          tableName: tableInfo.tableName,
          schema: tableInfo.schema,
          limit: rowBudgetForTable,
          timestampColumn: tableInfo.suggestedTimestampColumn,
          freshnessDate: tableInfo.hasTimestampColumn ? freshnessDateStr : undefined,
        });

        globalRowBudget -= recentRows.length;
        totalRowsIngested += recentRows.length;

        // ── v6.0: Write to datasets via DatasetWriter ──
        if (recentRows.length > 0) {
          const schema = this.columnsToSchema(tableInfo.columns);
          await writer.writeDataset(
            tableInfo.tableName,
            schema,
            recentRows,
            'SNAPSHOT',
            {
              job_type: 'full_sync',
              total_rows: await this.adapter.getRowCount(tableInfo.tableName, tableInfo.schema),
              recent_rows_ingested: recentRows.length,
              freshness_window_days: LIMITS.DATA_FRESHNESS_DAYS,
            }
          );
        }

        tablesProcessed++;
        await job.updateProgress(Math.floor((tablesProcessed / tablesToSync.length) * 100));

      } catch (err: any) {
        tablesFailed++;
        await writer.markError(tableInfo.tableName, err.message || 'Unknown error');
        workerLogger.error({
          tableName: tableInfo.tableName, error: err.message?.substring(0, 200),
        }, `❌ [${this.serviceType}] Failed to sync table`);
      }
    }

    // Update credential metadata
    const currentInterval = metadata?.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    await this.updateCredentialMetadata(connectionId, {
      last_full_sync: new Date().toISOString(),
      tables: this.tablesToMetadata(fullTables),
      last_sync_stats: {
        strategy: 'datasets_v6',
        tables_processed: tablesProcessed,
        tables_failed: tablesFailed,
        rows_ingested: totalRowsIngested,
        freshness_window_days: LIMITS.DATA_FRESHNESS_DAYS,
      },
      adaptive_interval_minutes: currentInterval,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync('credential', connectionId, currentInterval);

    workerLogger.info({ userId, tablesProcessed, tablesFailed, totalRowsIngested },
      `✅ [${this.serviceType}] Full sync complete`);
  }

  // ============================================================================
  // INCREMENTAL SYNC (v6.0: DatasetWriter)
  // ============================================================================

  protected async handleIncrementalSync(
    userId: string, connectionId: string, job: Job<PollingJobData>
  ): Promise<void> {
    const metadata = await this.getCredentialMetadata(connectionId);
    const tables: TableMetadata[] = metadata?.tables || [];
    const selectedTables: string[] = metadata?.selected_tables || [];
    const lastSync = metadata?.last_incremental_sync || metadata?.last_full_sync;

    if (!lastSync) {
      return this.handleFullSync(userId, connectionId, job);
    }

    const tablesWithTimestamp = tables.filter(t =>
      t.has_timestamp && t.timestamp_column && selectedTables.includes(t.name)
    );

    if (tablesWithTimestamp.length === 0) {
      return this.handleFullSync(userId, connectionId, job);
    }

    const hasColumnInfo = tablesWithTimestamp.some(t => t.columns && t.columns.length > 0);
    if (!hasColumnInfo) {
      workerLogger.info({ userId },
        `🔄 [${this.serviceType}] No column info. Running full sync to populate.`);
      return this.handleFullSync(userId, connectionId, job);
    }

    // ── v6.0: Initialize DatasetWriter ──
    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    await writer.init(metadata);

    workerLogger.info({ userId, tablesCount: tablesWithTimestamp.length, since: lastSync },
      `🔄 [${this.serviceType}] Incremental sync — ${tablesWithTimestamp.length} tables...`);

    let totalChanges = 0;
    let tablesChecked = 0;
    let tablesSkipped = 0;

    for (const tableMeta of tablesWithTimestamp) {
      try {
        const hasChanges = await this.adapter.hasChangesSince(
          tableMeta.name, tableMeta.schema, tableMeta.timestamp_column, lastSync
        );

        if (!hasChanges) {
          tablesSkipped++;
          continue;
        }

        tablesChecked++;

        const recentRows = await this.adapter.fetchRecentRows({
          tableName: tableMeta.name,
          schema: tableMeta.schema,
          limit: LIMITS.MAX_RECENT_ROWS_PER_TABLE,
          timestampColumn: tableMeta.timestamp_column,
          freshnessDate: lastSync.split('T')[0],
        });

        if (recentRows.length > 0) {
          workerLogger.info({ tableName: tableMeta.name, changes: recentRows.length },
            `🆕 [${this.serviceType}] ${recentRows.length} changes in ${tableMeta.name}`);

          // ── v6.0: Write to datasets ──
          const columns = tableMeta.columns || [];
          const schema = this.columnsToSchema(columns);

          await writer.writeDataset(
            tableMeta.name,
            schema,
            recentRows,
            'SNAPSHOT', // Full snapshot even for incremental (re-profiles the table)
            {
              job_type: 'incremental_sync',
              changes: recentRows.length,
              since: lastSync,
            }
          );

          totalChanges += recentRows.length;
        }
      } catch (err: any) {
        workerLogger.error({
          tableName: tableMeta.name, error: err.message?.substring(0, 200),
        }, `❌ [${this.serviceType}] Incremental sync failed for table`);
      }
    }

    // Adaptive backoff
    const currentInterval = metadata?.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = metadata?.sync_streak || { type: 'none', count: 0 };
    const hadChanges = totalChanges > 0;
    const { intervalMinutes: newInterval, streak: newStreak } = computeAdaptiveInterval(
      currentInterval, hadChanges, currentStreak
    );

    if (newInterval !== currentInterval) {
      workerLogger.info({
        previousInterval: currentInterval, newInterval, streak: newStreak,
        reason: hadChanges ? 'speedup' : 'backoff',
      }, `📊 [${this.serviceType}] Adaptive: ${currentInterval}min → ${newInterval}min`);
    }

    await this.updateCredentialMetadata(connectionId, {
      last_incremental_sync: new Date().toISOString(),
      last_incremental_changes: totalChanges,
      adaptive_interval_minutes: newInterval,
      sync_streak: newStreak,
    });

    await scheduleNextSync('credential', connectionId, newInterval);

    workerLogger.info({
      userId, totalChanges, tablesChecked, tablesSkipped, nextIntervalMin: newInterval,
    }, `✅ [${this.serviceType}] Incremental sync: ${totalChanges} changes, next in ${newInterval}min`);
  }

  // ============================================================================
  // CLEANUP (v6.0: deletes from datasets instead of data_signals)
  // ============================================================================

  protected async handleCleanup(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId }, `🧹 [${this.serviceType}] Cleaning up datasets...`);

    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    const deleted = await writer.deleteAll();

    if (deleted > 0) {
      workerLogger.info({ userId, deleted },
        `✅ [${this.serviceType}] Cleaned up ${deleted} datasets`);
    }
  }

  // ============================================================================
  // TEST CONNECTION (unchanged)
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

  // ============================================================================
  // INITIAL LOAD (v6.0: DatasetWriter)
  // ============================================================================

  protected async handleInitialLoad(
    userId: string, connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>,
    job: Job<PollingJobData>
  ): Promise<void> {
    const { tableName, schema: tableSchema, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;
    workerLogger.info({ userId, connectionId, tableName },
      `📥 [${this.serviceType}] Starting initial load...`);

    const metadata = await this.getCredentialMetadata(connectionId);
    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    await writer.init(metadata);

    let totalRows = 0;
    let lastValue: string | number | null = null;
    let batchNumber = 0;
    const allRows: Record<string, any>[] = [];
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
      allRows.push(...result.rows);

      await job.updateProgress(Math.min(99, batchNumber * 10));
      if (!result.hasMore || result.rows.length < BATCH_SIZE) break;
    }

    // Write all rows as a dataset
    if (allRows.length > 0) {
      // Infer schema from first row
      const schema: ColumnSchema[] = Object.entries(allRows[0]).map(([key, val]) => ({
        name: key,
        type: inferType(val),
        nullable: true,
      }));

      await writer.writeDataset(tableName, schema, allRows, 'SNAPSHOT', {
        job_type: 'initial_load', total_rows: totalRows,
      });
    }

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue, strategy,
      rowsProcessed: totalRows, status: 'active',
    });

    workerLogger.info({ userId, connectionId, tableName, totalRows, batches: batchNumber },
      `✅ [${this.serviceType}] Initial load complete`);
  }

  // ============================================================================
  // INCREMENTAL POLL (v6.0: DatasetWriter)
  // ============================================================================

  protected async handleIncrementalPoll(
    userId: string, connectionId: string,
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

    // Write via DatasetWriter
    const metadata = await this.getCredentialMetadata(connectionId);
    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    await writer.init(metadata);

    const schema: ColumnSchema[] = Object.entries(result.rows[0]).map(([key, val]) => ({
      name: key, type: inferType(val), nullable: true,
    }));

    await writer.writeDataset(tableName, schema, result.rows, 'SNAPSHOT', {
      job_type: 'incremental_poll', changes: result.rows.length,
    });

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue: result.lastValue, strategy,
      rowsProcessed: (previousState?.rows_processed || 0) + result.rows.length,
      status: 'active',
    });
  }

  // ============================================================================
  // WORKER LIFECYCLE (unchanged)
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
    });

    this.worker.on('error', (err) => {
      workerLogger.error({ err }, `[${this.serviceType}] Worker error`);
    });

    workerLogger.info(`🔄 [${this.serviceType}] Polling Worker started (v6.0 — datasets)`);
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

// ============================================================================
// UTILITY: Infer column type from JS value
// ============================================================================

function inferType(value: any): string {
  if (value === null || value === undefined) return 'string';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (value instanceof Date) return 'datetime';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return 'datetime';
    return 'string';
  }
  if (typeof value === 'object') return 'json';
  return 'string';
}