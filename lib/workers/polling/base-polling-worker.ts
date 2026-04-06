// lib/workers/polling/base-polling-worker.ts
/**
 * Base Polling Worker (Abstract Class) - v7.0 — STREAMING PARADIGM
 *
 * v7.0 CHANGES (from v6.0):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - MAX_TOTAL_ROWS global budget → each table gets its own limit
 *   - globalRowBudget decrement loop → tables never starved
 *   - allRows.push(...) accumulation in handleInitialLoad → streaming
 *   - SNAPSHOT mode in incremental handlers → UPSERT (no delete-all)
 *   - Hard caps: MAX_TABLES=50 → configurable from sync_config
 *   - MAX_RECENT_ROWS_PER_TABLE=100 → configurable per table
 *
 * ADDED:
 *   - createStreamingFetcher(): async generator that yields batches
 *     from the adapter without accumulating in RAM
 *   - handleFullSync uses REPLACE mode (upsert + cleanup stale)
 *   - handleIncrementalSync uses UPSERT mode (no delete, only add/update)
 *   - handleIncrementalPoll uses UPSERT mode
 *   - handleInitialLoad streams directly: fetch batch → write batch → next
 *   - Per-table row limits from sync_config (user-configurable)
 *   - Configurable defaults via LIMITS (safe but not restrictive)
 *
 * UNCHANGED:
 *   - Polling scheduler integration (scheduleNextSync / next_sync_at)
 *   - Adaptive backoff (computeAdaptiveInterval)
 *   - Credential management (workerDb direct pg)
 *   - Polling state management
 *   - Discovery (saves to credential metadata, no datasets)
 *   - Individual workers (oracle, mysql, etc.) inherit WITHOUT changes
 *   - Box worker, Notion worker, Drive worker — all unchanged
 *   - Worker lifecycle (start/stop)
 *   - All types and interfaces
 *
 * BOTTLENECKS RESOLVED:
 *   B4  — MAX_TABLES=50 hard cap → removed, uses selectedTables.length
 *   B5  — MAX_RECENT_ROWS_PER_TABLE=100 → configurable, default 1000
 *   B6  — MAX_TOTAL_ROWS=10,000 global budget → eliminated entirely
 *   B7  — allRows.push() OOM in initialLoad → streaming, max 1 batch in RAM
 *   B8  — handleIncrementalPoll SNAPSHOT → UPSERT (no delete-all)
 *   B9  — handleIncrementalSync SNAPSHOT → UPSERT
 *   B10 — globalRowBudget starving late tables → each table independent
 *
 * MEMORY PROFILE (200 tables × 150 rows):
 *   v6: allRows[] could hold 30K rows in RAM = ~60MB+ (OOM risk)
 *   v7: max 1 batch of 500 rows in RAM = ~1MB (constant, safe)
 *
 * ARCHITECTURE:
 * ┌──────────────────────────────────────────────────────────────────┐
 * │ v6: fetch all → accumulate array → writeDataset(array)          │
 * │ v7: fetch batch → yield → writeDatasetStreaming(iterable)       │
 * └──────────────────────────────────────────────────────────────────┘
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

/**
 * v7.0: Limits are DEFAULTS, not hard caps.
 * Per-table overrides come from sync_config (user-configurable in UI).
 * No global row budget — each table is independent.
 */
const LIMITS = {
  /** Default rows per table when sync_config doesn't specify. */
  DEFAULT_ROWS_PER_TABLE: 1_000,

  /** Absolute max rows per table — safety valve, not a business limit. */
  MAX_ROWS_PER_TABLE: 50_000,

  /** Batch size for streaming fetch → write cycles. */
  FETCH_BATCH_SIZE: 500,

  /** How far back to look for "recent" rows (days). */
  DATA_FRESHNESS_DAYS: 90,

  /** Sample rows for schema inference when columns are unknown. */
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
// TYPES (unchanged — all consuming workers stay compatible)
// ============================================================================

export type PollingStrategy = 'timestamp' | 'sequence' | 'hash' | 'cdc' | 'full_scan';

export interface PollingJobData {
  userId: string;
  connectionId?: string;
  credentialId?: string;
  /**
   * Camino Z: identifies the specific `project_files` row of type='sync'
   * that this job should process. The worker reads selectedTables, syncConfig,
   * and outputFolder from the sync file's metadata. When omitted, the job is
   * legacy and the worker logs a warn + skip (we no longer fall back to
   * credential metadata for sync config).
   */
  syncFileId?: string;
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
// ADAPTIVE BACKOFF HELPER (unchanged)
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
// ABSTRACT DATABASE ADAPTER (unchanged)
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
// STREAMING FETCHER
// ============================================================================

/**
 * Creates an async generator that fetches rows from the adapter in batches
 * and yields each batch immediately. RAM never holds more than one batch.
 *
 * This is the core of v7.0's streaming architecture:
 *   adapter.fetchRows(limit: 500) → yield 500 → fetchRows(next 500) → yield ...
 *
 * The yielded batches are consumed directly by DatasetWriter.writeDatasetStreaming()
 * which writes each batch to Postgres as it arrives.
 *
 * Also captures schema from the first row (for initial_load where columns are unknown).
 */
interface StreamingFetchResult {
  batches: AsyncIterable<Record<string, any>[]>;
  /** Total rows fetched (available after iteration completes). */
  stats: { totalRows: number; lastValue: string | number | null; batchCount: number };
  /** Schema inferred from first batch (available after first yield). */
  inferredSchema: ColumnSchema[] | null;
}

function createStreamingFetcher(
  adapter: BaseDatabaseAdapter,
  config: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    lastValue?: string | number | null;
    maxRows: number;
    batchSize: number;
    customQuery?: string;
  },
): StreamingFetchResult {
  const stats = { totalRows: 0, lastValue: config.lastValue ?? null, batchCount: 0 };
  let inferredSchema: ColumnSchema[] | null = null;

  async function* generate(): AsyncIterable<Record<string, any>[]> {
    let currentLastValue = config.lastValue ?? null;
    let remaining = config.maxRows;

    while (remaining > 0) {
      const fetchLimit = Math.min(config.batchSize, remaining);

      const result = await adapter.fetchRows({
        tableName: config.tableName,
        schema: config.schema,
        strategy: config.strategy,
        timestampColumn: config.timestampColumn,
        sequenceColumn: config.sequenceColumn,
        lastValue: currentLastValue,
        limit: fetchLimit,
        customQuery: config.customQuery,
      });

      if (result.rows.length === 0) break;

      // Infer schema from first batch if not already set
      if (!inferredSchema && result.rows.length > 0) {
        inferredSchema = Object.entries(result.rows[0]).map(([key, val]) => ({
          name: key,
          type: inferType(val),
          nullable: true,
        }));
      }

      stats.totalRows += result.rows.length;
      stats.lastValue = result.lastValue;
      stats.batchCount++;
      remaining -= result.rows.length;
      currentLastValue = result.lastValue;

      yield result.rows;

      if (!result.hasMore || result.rows.length < fetchLimit) break;
    }
  }

  return {
    batches: generate(),
    stats,
    get inferredSchema() { return inferredSchema; },
  };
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
  // CREDENTIAL MANAGEMENT (unchanged)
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
  // SYNC CONTEXT — Camino Z
  //
  // Loads the per-sync configuration from a project_files row of type='sync'.
  // Every job that processes data (full_sync, incremental_sync, initial_load,
  // incremental_poll) requires a syncFileId in its payload — that file is the
  // single source of truth for what tables to sync, with what config, into
  // what output folder. Returns null when the syncFileId is missing or the
  // file is gone (trashed/deleted), and the caller should skip the job.
  // ============================================================================

  protected async loadSyncContext(
    job: Job<PollingJobData>
  ): Promise<{
    syncFileId: string;
    selectedTables: string[];
    syncConfig: Record<string, any>;
    outputFolder: { projectId: string; folderId: string | null; folderPath?: string; projectName?: string } | null;
    syncMetadata: Record<string, any>;
  } | null> {
    const syncFileId = job.data.syncFileId;
    if (!syncFileId) {
      workerLogger.warn(
        { jobId: job.id, jobType: job.data.jobType, service: this.serviceType },
        `[${this.serviceType}] Job missing syncFileId — skipping (Camino Z requires per-sync identification)`
      );
      return null;
    }
    const syncFile = await workerDb.getSyncFile(syncFileId);
    if (!syncFile) {
      workerLogger.warn(
        { syncFileId, service: this.serviceType },
        `[${this.serviceType}] Sync file not found or trashed — skipping`
      );
      return null;
    }
    const meta = (syncFile.metadata || {}) as Record<string, any>;
    const rawOutput = meta.outputFolder || null;
    return {
      syncFileId,
      selectedTables: Array.isArray(meta.selectedTables) ? meta.selectedTables : [],
      syncConfig: (meta.syncConfig as Record<string, any>) || {},
      outputFolder: rawOutput
        ? {
            projectId: rawOutput.projectId,
            folderId: rawOutput.folderId || null,
            folderPath: rawOutput.folderPath,
            projectName: rawOutput.projectName,
          }
        : null,
      syncMetadata: meta,
    };
  }

  protected async updateSyncFileMetadata(
    syncFileId: string, updates: Record<string, any>
  ): Promise<void> {
    await workerDb.updateSyncFileMetadata(syncFileId, updates);
  }

  // ============================================================================
  // SCHEMA HELPER (unchanged)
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
  // ROW LIMIT HELPER
  // ============================================================================

  /**
   * Resolves the row limit for a specific table.
   * Priority: sync_config[table].rowLimit → LIMITS.DEFAULT_ROWS_PER_TABLE
   * Capped at LIMITS.MAX_ROWS_PER_TABLE as safety valve.
   */
  private getTableRowLimit(tableName: string, syncConfig: Record<string, any>): number {
    const configured = syncConfig?.[tableName]?.rowLimit;
    const limit = configured || LIMITS.DEFAULT_ROWS_PER_TABLE;
    return Math.min(limit, LIMITS.MAX_ROWS_PER_TABLE);
  }

  // ============================================================================
  // METADATA HELPERS (unchanged)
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
  // JOB HANDLERS - MAIN DISPATCHER (unchanged)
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
          await this.handleIncrementalPoll(userId, connectionId, tableConfig, job);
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
  // DISCOVERY (unchanged)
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
  // FULL SYNC — v7.0: Streaming + REPLACE mode + no global budget
  //
  // v6: fetch all rows per table → array → writeDataset(array, 'SNAPSHOT')
  //     SNAPSHOT = delete ALL rows, then insert. Blocks table.
  //     Global budget: once exhausted, remaining tables get 0 rows.
  //
  // v7: fetch batch → yield → writeDatasetStreaming(iterable, 'REPLACE')
  //     REPLACE = upsert all rows, then delete stale beyond new count.
  //     No global budget: each table gets its own configured limit.
  //     RAM: max 1 batch (500 rows) at any time.
  // ============================================================================

  protected async handleFullSync(
    userId: string, connectionId: string, job: Job<PollingJobData>
  ): Promise<void> {
    // Camino Z: per-sync config comes from project_files row of type='sync'
    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;

    const { syncFileId, selectedTables, syncConfig, outputFolder, syncMetadata } = ctx;

    if (selectedTables.length === 0) {
      workerLogger.info({ userId, syncFileId }, `⏸️ [${this.serviceType}] Sync has no tables selected. Skipping.`);
      return;
    }

    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — datasets won't be persisted.`);
    }

    // ── Live discovery is the source of truth ──
    // We don't depend on credential.metadata.tables cache for the filter, because:
    //   1. The cache might be stale or never written for fresh credentials
    //   2. We need the live column info anyway for streaming fetch + schema inference
    // The cache becomes a side-effect of this sync (we refresh it below).
    const fullTables = await this.adapter.discoverTables();
    const tableMap = new Map(fullTables.map(t => [t.tableName, t]));
    const tablesToSync = selectedTables
      .map(name => tableMap.get(name))
      .filter((t): t is NonNullable<typeof t> => !!t);

    if (tablesToSync.length === 0) {
      workerLogger.warn(
        { userId, syncFileId, selectedTables, discoveredCount: fullTables.length },
        `⚠️ [${this.serviceType}] None of the selected tables exist in the live source. Skipping.`
      );
      // Still bump the credential heartbeat so the UI poll completes
      await this.updateCredentialMetadata(connectionId, {
        last_full_sync: new Date().toISOString(),
      });
      return;
    }

    workerLogger.info({ userId, syncFileId, tablesCount: tablesToSync.length, selected: selectedTables },
      `📦 [${this.serviceType}] Full sync — ${tablesToSync.length} tables...`);

    const freshnessDate = new Date();
    freshnessDate.setDate(freshnessDate.getDate() - LIMITS.DATA_FRESHNESS_DAYS);
    const freshnessDateStr = freshnessDate.toISOString().split('T')[0];

    let tablesProcessed = 0;
    let tablesFailed = 0;
    let totalRowsIngested = 0;

    for (const tableInfo of tablesToSync) {
      const rowLimit = this.getTableRowLimit(tableInfo.tableName, syncConfig);

      try {
        workerLogger.info({ tableName: tableInfo.tableName, rowLimit },
          `📊 [${this.serviceType}] Syncing ${tableInfo.tableName} (limit: ${rowLimit})...`);

        const schema = this.columnsToSchema(tableInfo.columns);

        // ── v7.0: Streaming fetch → streaming write ──
        const fetcher = createStreamingFetcher(this.adapter, {
          tableName: tableInfo.tableName,
          schema: tableInfo.schema,
          strategy: tableInfo.suggestedTimestampColumn ? 'timestamp' : 'full_scan',
          timestampColumn: tableInfo.suggestedTimestampColumn,
          lastValue: tableInfo.hasTimestampColumn ? freshnessDateStr : null,
          maxRows: rowLimit,
          batchSize: LIMITS.FETCH_BATCH_SIZE,
        });

        await writer.writeDatasetStreaming(
          tableInfo.tableName,
          schema,
          fetcher.batches,
          'REPLACE', // Upsert all + cleanup stale (no delete-all lock)
          {
            job_type: 'full_sync',
            total_rows: await this.adapter.getRowCount(tableInfo.tableName, tableInfo.schema),
            recent_rows_ingested: fetcher.stats.totalRows,
            freshness_window_days: LIMITS.DATA_FRESHNESS_DAYS,
          }
        );

        totalRowsIngested += fetcher.stats.totalRows;
        tablesProcessed++;

        workerLogger.info({
          tableName: tableInfo.tableName,
          rowsFetched: fetcher.stats.totalRows,
          batches: fetcher.stats.batchCount,
        }, `📊 [${this.serviceType}] ${tableInfo.tableName}: ${fetcher.stats.totalRows} rows in ${fetcher.stats.batchCount} batches`);

        await job.updateProgress(Math.floor((tablesProcessed / tablesToSync.length) * 100));

      } catch (err: any) {
        tablesFailed++;
        await writer.markError(tableInfo.tableName, err.message || 'Unknown error');
        workerLogger.error({
          tableName: tableInfo.tableName, error: err.message?.substring(0, 200),
        }, `❌ [${this.serviceType}] Failed to sync table`);
      }
    }

    // Per-sync stats live on the sync file's metadata
    const completedAt = new Date().toISOString();
    const currentInterval = (syncMetadata?.adaptiveIntervalMinutes as number) || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    await this.updateSyncFileMetadata(syncFileId, {
      lastFullSync: completedAt,
      lastSyncStats: {
        strategy: 'streaming_v7',
        tablesProcessed,
        tablesFailed,
        rowsIngested: totalRowsIngested,
        freshnessWindowDays: LIMITS.DATA_FRESHNESS_DAYS,
      },
      adaptiveIntervalMinutes: currentInterval,
      syncStreak: { type: 'none', count: 0 } as SyncStreak,
    });

    // Credential metadata gets:
    //   - Refreshed discovery cache (`tables`) for incremental syncs
    //   - A `last_full_sync` heartbeat so the SourceDetailView's polling
    //     completion check (which still queries credential metadata) can
    //     detect "any sync of this credential just completed". This is the
    //     cheapest bridge between the per-sync write surface and the
    //     legacy per-credential read surface used by the UI.
    await this.updateCredentialMetadata(connectionId, {
      tables: this.tablesToMetadata(fullTables),
      last_full_sync: completedAt,
    });

    // Reschedule the credential — when its next_sync_at fires, the scheduler
    // will fan out one job per active sync file of this credential.
    await scheduleNextSync('credential', connectionId, currentInterval);

    workerLogger.info({ userId, syncFileId, tablesProcessed, tablesFailed, totalRowsIngested },
      `✅ [${this.serviceType}] Full sync complete`);
  }

  // ============================================================================
  // INCREMENTAL SYNC — v7.0: UPSERT mode (no delete, only add/update)
  //
  // v6: fetched recent rows → writeDataset(array, 'SNAPSHOT')
  //     SNAPSHOT on incremental = destroyed all existing data before re-inserting.
  //
  // v7: fetched recent rows → writeDatasetStreaming(iterable, 'UPSERT')
  //     UPSERT = insert new rows, update changed rows, keep existing untouched.
  //     Per-table limits from sync_config. No global budget.
  // ============================================================================

  protected async handleIncrementalSync(
    userId: string, connectionId: string, job: Job<PollingJobData>
  ): Promise<void> {
    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;

    const { syncFileId, selectedTables, syncConfig, outputFolder, syncMetadata } = ctx;

    // Discovery cache (table list with columns) is shared across all syncs of
    // a credential.
    const credMetadata = await this.getCredentialMetadata(connectionId);
    const tables: TableMetadata[] = credMetadata?.tables || [];
    const lastSync = (syncMetadata?.lastIncrementalSync as string) || (syncMetadata?.lastFullSync as string);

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
      workerLogger.info({ userId, syncFileId },
        `🔄 [${this.serviceType}] No column info. Running full sync to populate.`);
      return this.handleFullSync(userId, connectionId, job);
    }

    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — datasets won't be persisted.`);
    }

    workerLogger.info({ userId, syncFileId, tablesCount: tablesWithTimestamp.length, since: lastSync },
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
        const rowLimit = this.getTableRowLimit(tableMeta.name, syncConfig);
        const columns = tableMeta.columns || [];
        const schema = this.columnsToSchema(columns);

        // ── v7.0: Streaming fetch → UPSERT write ──
        const fetcher = createStreamingFetcher(this.adapter, {
          tableName: tableMeta.name,
          schema: tableMeta.schema,
          strategy: 'timestamp',
          timestampColumn: tableMeta.timestamp_column,
          lastValue: lastSync.split('T')[0],
          maxRows: rowLimit,
          batchSize: LIMITS.FETCH_BATCH_SIZE,
        });

        await writer.writeDatasetStreaming(
          tableMeta.name,
          schema,
          fetcher.batches,
          'UPSERT', // ← No delete. Add new rows, update changed rows.
          {
            job_type: 'incremental_sync',
            changes: fetcher.stats.totalRows,
            since: lastSync,
          }
        );

        if (fetcher.stats.totalRows > 0) {
          workerLogger.info({ tableName: tableMeta.name, changes: fetcher.stats.totalRows },
            `🆕 [${this.serviceType}] ${fetcher.stats.totalRows} changes in ${tableMeta.name}`);
          totalChanges += fetcher.stats.totalRows;
        }

      } catch (err: any) {
        workerLogger.error({
          tableName: tableMeta.name, error: err.message?.substring(0, 200),
        }, `❌ [${this.serviceType}] Incremental sync failed for table`);
      }
    }

    // Adaptive backoff — per-sync state lives on the sync file
    const currentInterval = (syncMetadata?.adaptiveIntervalMinutes as number) || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = (syncMetadata?.syncStreak as SyncStreak) || { type: 'none', count: 0 };
    const hadChanges = totalChanges > 0;
    const { intervalMinutes: newInterval, streak: newStreak } = computeAdaptiveInterval(
      currentInterval, hadChanges, currentStreak
    );

    if (newInterval !== currentInterval) {
      workerLogger.info({
        syncFileId, previousInterval: currentInterval, newInterval, streak: newStreak,
        reason: hadChanges ? 'speedup' : 'backoff',
      }, `📊 [${this.serviceType}] Adaptive: ${currentInterval}min → ${newInterval}min`);
    }

    const completedAt = new Date().toISOString();
    await this.updateSyncFileMetadata(syncFileId, {
      lastIncrementalSync: completedAt,
      lastIncrementalChanges: totalChanges,
      adaptiveIntervalMinutes: newInterval,
      syncStreak: newStreak,
    });

    // Heartbeat on the credential so legacy polling endpoints can detect
    // "this credential just had a sync run" without querying every sync file.
    await this.updateCredentialMetadata(connectionId, {
      last_incremental_sync: completedAt,
    });

    await scheduleNextSync('credential', connectionId, newInterval);

    workerLogger.info({
      userId, syncFileId, totalChanges, tablesChecked, tablesSkipped, nextIntervalMin: newInterval,
    }, `✅ [${this.serviceType}] Incremental sync: ${totalChanges} changes, next in ${newInterval}min`);
  }

  // ============================================================================
  // INITIAL LOAD — v7.0: Streaming (zero RAM accumulation)
  //
  // v6: while (hasMore) { allRows.push(...batch) } → writeDataset(allRows)
  //     Problem: allRows grows unbounded → OOM with large tables.
  //
  // v7: createStreamingFetcher() → writeDatasetStreaming(fetcher.batches)
  //     Each batch is fetched, yielded, written, and garbage collected.
  //     RAM: constant ~1MB regardless of table size.
  // ============================================================================

  protected async handleInitialLoad(
    userId: string, connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>,
    job: Job<PollingJobData>
  ): Promise<void> {
    const { tableName, schema: tableSchema, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;
    workerLogger.info({ userId, connectionId, tableName },
      `📥 [${this.serviceType}] Starting initial load...`);

    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;
    const { syncConfig, outputFolder } = ctx;

    // Discovery cache for column inference fallback
    const credMetadata = await this.getCredentialMetadata(connectionId);

    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId: ctx.syncFileId },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — datasets won't be persisted.`);
    }

    const rowLimit = this.getTableRowLimit(tableName, syncConfig);

    // ── v7.0: Streaming fetch with progress tracking ──
    const fetcher = createStreamingFetcher(this.adapter, {
      tableName,
      schema: tableSchema,
      strategy,
      timestampColumn,
      sequenceColumn,
      lastValue: null,
      maxRows: rowLimit,
      batchSize: LIMITS.FETCH_BATCH_SIZE,
      customQuery,
    });

    // Wrap batches to track progress
    async function* withProgress(
      batches: AsyncIterable<Record<string, any>[]>,
      jobRef: Job<PollingJobData>,
    ): AsyncIterable<Record<string, any>[]> {
      let batchCount = 0;
      for await (const batch of batches) {
        batchCount++;
        await jobRef.updateProgress(Math.min(99, batchCount * 5));
        yield batch;
      }
    }

    // Schema: use tableConfig columns if available, otherwise infer from first batch
    // We need at least a placeholder schema to start writing — DatasetWriter handles schema
    // in findOrCreateDataset, and it will be updated with real columns after iteration
    let schema: ColumnSchema[] = [];

    // Try to get schema from discovery cache (lives on credential metadata)
    const allTables: TableMetadata[] = credMetadata?.tables || [];
    const tableMetaEntry = allTables.find(t => t.name === tableName);
    if (tableMetaEntry?.columns && tableMetaEntry.columns.length > 0) {
      schema = this.columnsToSchema(tableMetaEntry.columns);
    }

    // If no schema available, we need to peek at the first batch
    if (schema.length === 0) {
      // Use a buffered wrapper that peeks the first batch for schema inference
      const buffered = createBufferedBatches(fetcher.batches);
      const firstBatch = await buffered.peek();

      if (firstBatch && firstBatch.length > 0) {
        schema = Object.entries(firstBatch[0]).map(([key, val]) => ({
          name: key,
          type: inferType(val),
          nullable: true,
        }));
      }

      // Write using the buffered iterable (includes the first batch)
      await writer.writeDatasetStreaming(
        tableName,
        schema,
        withProgress(buffered.iterate(), job),
        'REPLACE',
        { job_type: 'initial_load' }
      );
    } else {
      // Schema already known — stream directly
      await writer.writeDatasetStreaming(
        tableName,
        schema,
        withProgress(fetcher.batches, job),
        'REPLACE',
        { job_type: 'initial_load' }
      );
    }

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue: fetcher.stats.lastValue,
      strategy,
      rowsProcessed: fetcher.stats.totalRows,
      status: 'active',
    });

    workerLogger.info({
      userId, connectionId, tableName,
      totalRows: fetcher.stats.totalRows,
      batches: fetcher.stats.batchCount,
    }, `✅ [${this.serviceType}] Initial load complete (streamed)`);
  }

  // ============================================================================
  // INCREMENTAL POLL — v7.0: UPSERT mode (was SNAPSHOT)
  //
  // v6: fetchRows(limit: 5000) → writeDataset(rows, 'SNAPSHOT')
  //     SNAPSHOT = deleted ALL existing rows before inserting 5K new ones.
  //
  // v7: streaming fetch → writeDatasetStreaming(batches, 'UPSERT')
  //     UPSERT = only add/update changed rows. Existing data preserved.
  // ============================================================================

  protected async handleIncrementalPoll(
    userId: string, connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>,
    job: Job<PollingJobData>
  ): Promise<void> {
    const { tableName, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;
    const previousState = await this.getPollingState(connectionId, tableName);
    const lastValue = previousState?.last_value || null;

    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;
    const { syncConfig, outputFolder } = ctx;
    const rowLimit = this.getTableRowLimit(tableName, syncConfig);

    // ── v7.0: Streaming fetch ──
    const fetcher = createStreamingFetcher(this.adapter, {
      tableName,
      strategy,
      timestampColumn,
      sequenceColumn,
      lastValue,
      maxRows: rowLimit,
      batchSize: LIMITS.FETCH_BATCH_SIZE,
      customQuery,
    });

    // Peek to check if there are changes (without consuming the whole stream)
    const buffered = createBufferedBatches(fetcher.batches);
    const firstBatch = await buffered.peek();

    if (!firstBatch || firstBatch.length === 0) {
      workerLogger.info({ tableName }, `😴 [${this.serviceType}] No changes detected`);
      return;
    }

    // Infer schema from first batch
    const schema: ColumnSchema[] = Object.entries(firstBatch[0]).map(([key, val]) => ({
      name: key, type: inferType(val), nullable: true,
    }));

    // Write via DatasetWriter — UPSERT mode
    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId: ctx.syncFileId, tableName },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — incremental_poll won't persist data.`);
    }

    await writer.writeDatasetStreaming(
      tableName,
      schema,
      buffered.iterate(),
      'UPSERT', // ← No delete. Only add/update.
      {
        job_type: 'incremental_poll',
        changes: fetcher.stats.totalRows,
      }
    );

    workerLogger.info({ tableName, changesDetected: fetcher.stats.totalRows },
      `🆕 [${this.serviceType}] ${fetcher.stats.totalRows} changes written`);

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue: fetcher.stats.lastValue,
      strategy,
      rowsProcessed: (previousState?.rows_processed || 0) + fetcher.stats.totalRows,
      status: 'active',
    });
  }

  // ============================================================================
  // CLEANUP (unchanged — uses DatasetWriter.deleteAll)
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

    workerLogger.info(`🔄 [${this.serviceType}] Polling Worker started (v7.0 — streaming)`);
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
// UTILITY: Infer column type from JS value (unchanged)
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

// ============================================================================
// UTILITY: Buffered async iterable (peek without consuming)
// ============================================================================

/**
 * Wraps an AsyncIterable so you can peek at the first batch
 * without losing it. Used by handleInitialLoad and handleIncrementalPoll
 * to infer schema from the first row before starting the streaming write.
 *
 * Usage:
 *   const buffered = createBufferedBatches(asyncIterable);
 *   const first = await buffered.peek(); // reads first batch, caches it
 *   // ... inspect first batch for schema ...
 *   for await (const batch of buffered.iterate()) {
 *     // first batch is yielded first, then the rest
 *   }
 */
function createBufferedBatches<T>(source: AsyncIterable<T>) {
  let firstValue: T | undefined;
  let firstRead = false;
  let exhausted = false;
  const iterator = source[Symbol.asyncIterator]();

  return {
    async peek(): Promise<T | undefined> {
      if (firstRead) return firstValue;
      const result = await iterator.next();
      firstRead = true;
      if (result.done) {
        exhausted = true;
        return undefined;
      }
      firstValue = result.value;
      return firstValue;
    },

    async *iterate(): AsyncIterable<T> {
      // Ensure peek has been called
      if (!firstRead) {
        await this.peek();
      }

      // Yield buffered first value
      if (!exhausted && firstValue !== undefined) {
        yield firstValue;
      }

      // Yield rest from original iterator
      if (!exhausted) {
        while (true) {
          const result = await iterator.next();
          if (result.done) break;
          yield result.value;
        }
      }
    },
  };
}