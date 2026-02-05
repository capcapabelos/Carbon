// lib/workers/polling/base-polling-worker.ts
/**
 * Base Polling Worker (Abstract Class) - v3.2
 * 
 * Clase base que define el patrón para TODOS los polling workers.
 * Cada servicio (MySQL, PostgreSQL, Supabase, DynamoDB, etc.) extiende esta clase.
 * 
 * FILOSOFÍA:
 * - Cada servicio tiene su propio worker
 * - La lógica común está aquí
 * - Los servicios solo implementan la conexión y fetch
 * 
 * v3.2 CHANGES:
 * - DB sources now write DIRECTLY to data_signals, bypassing the ingestion queue.
 *   The ingestion worker's "fast path" for DB sources was just a passthrough
 *   (no Gemini, no spam check) but introduced a failure point where jobs could
 *   be misclassified as spam by stale/alternative ingestion worker instances.
 *   Writing directly is faster, simpler, and 100% reliable.
 * 
 * v3.1 CHANGES:
 * - handleFullSync and handleIncrementalSync now re-read metadata fresh
 *   from DB instead of using stale param from processJob, preventing race
 *   conditions where concurrent writers (discovery, status updates) overwrite
 *   selected_tables before full_sync reads them.
 * 
 * v3.0 CHANGES:
 * - Incremental sync NO longer calls discoverTables() — uses metadata.tables
 * - Quick change detection via hasChangesSince() (adapters override for SQL MAX)
 * - Adaptive backoff: interval grows when no changes, shrinks when active
 * - Discovery and full_sync now store full column info in metadata
 * - Per-credential adaptive_interval_minutes stored in metadata
 * 
 * ADAPTIVE BACKOFF:
 * - Default interval: 30 minutes
 * - After 3 consecutive no-change syncs: interval × 1.5 (max 360 min / 6h)
 * - After 2 consecutive change syncs: interval ÷ 1.5 (min 10 min)
 * - Streak resets when pattern flips (changes → no changes or vice versa)
 * 
 * STORAGE:
 * - Credentials: user_credentials.encrypted_data (AES-256-GCM)
 * - Tables & Selection: user_credentials.metadata.tables / selected_tables
 * - Columns: user_credentials.metadata.tables[].columns (stored at discovery)
 * - Adaptive: user_credentials.metadata.adaptive_interval_minutes / sync_streak
 * - State: polling_states
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { getPersistenceQueue } from '@/lib/queues/definitions';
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
};

/** Adaptive backoff configuration */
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
    return `**Total Rows:** ${rowCount.toLocaleString()}`;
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
  // CREDENTIAL MANAGEMENT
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

  protected async getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
    const { data } = await supabaseAdmin
      .from('user_credentials')
      .select('metadata')
      .eq('id', credentialId)
      .single();
    return data?.metadata || null;
  }

  protected async updateCredentialMetadata(
    credentialId: string, updates: Record<string, any>
  ): Promise<void> {
    const { data: current } = await supabaseAdmin
      .from('user_credentials')
      .select('metadata')
      .eq('id', credentialId)
      .single();

    const newMetadata = { ...(current?.metadata || {}), ...updates };

    await supabaseAdmin
      .from('user_credentials')
      .update({ metadata: newMetadata, updated_at: new Date().toISOString() })
      .eq('id', credentialId);
  }

  // ============================================================================
  // STABLE SOURCE IDS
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
  // DIRECT data_signals PERSISTENCE (v3.2)
  //
  // Replaces the ingestion queue hop for DB sources. The ingestion worker's
  // "fast path" was: no Gemini, no spam check, just metadata inference + upsert.
  // We do exactly that here — same logic, zero queue dependency.
  // ============================================================================

  protected async persistToDataSignals(
    userId: string,
    sourceTable: string,
    sourceId: string,
    content: string,
    jobMetadata: Record<string, any>
  ): Promise<void> {
    const tableName = jobMetadata.table_name || sourceTable;
    const totalRows = jobMetadata.total_rows || 'unknown';
    const jobType = jobMetadata.job_type || 'sync';

    // Category
    const lower = sourceTable.toLowerCase();
    let category = 'METRIC';
    if (lower.includes('schema') || lower.includes('discovery')) category = 'DOCUMENT';

    // Basic entity extraction (no LLM)
    const entities: Record<string, any> = {
      people: [], organizations: [], amounts: [], dates: [],
      locations: [], products: [], references: [],
    };

    const tableMatches = content.match(/### (\w+)/g);
    if (tableMatches) {
      entities.references = tableMatches.map((m: string) => m.replace('### ', ''));
    }

    const amountMatches = content.match(/sum=([0-9,.]+)/gi);
    if (amountMatches) {
      entities.amounts = amountMatches.slice(0, 10).map((m: string) => ({
        value: parseFloat(m.replace('sum=', '').replace(/,/g, '')),
        currency: 'USD',
      })).filter((a: any) => !isNaN(a.value));
    }

    const dateMatches = content.match(/\d{4}-\d{2}-\d{2}/g);
    if (dateMatches) {
      entities.dates = [...new Set(dateMatches)].slice(0, 10);
    }

    // Summary
    let summary: string;
    if (jobType === 'schema_overview') {
      summary = `Database schema with ${jobMetadata.tables_count || '?'} tables discovered`;
    } else if (jobType === 'table_profile' || jobType === 'incremental_profile') {
      const recentRows = jobMetadata.recent_rows_ingested || jobMetadata.changes || '?';
      summary = `Profile of ${tableName}: ${totalRows} total rows, ${recentRows} recent rows ingested with statistics`;
    } else {
      summary = `Database data from ${tableName} (${totalRows} rows)`;
    }

    // Richness
    let richness = 5;
    if (content.includes('## Statistics') || content.includes('**Total Rows:**')) richness += 1;
    if (content.includes('## Sample Data')) richness += 1;
    if (content.includes('## Most Recent')) richness += 1;
    if (content.includes('## Detected Relationships')) richness += 1;
    if (content.length > 2000) richness += 1;
    richness = Math.min(10, Math.max(1, richness));

    // Upsert
    const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
      user_id: userId,
      source_table: sourceTable,
      source_id: sourceId,
      category,
      richness_score: richness,
      summary,
      raw_intent: `Database ${jobType} for ${tableName}`,
      entities,
      extraction_confidence: 0.95,
      raw_content: content,
      status: 'indexed',
      metadata: {
        ...jobMetadata,
        ingestion_source_type: 'database',
        ingested_at: new Date().toISOString(),
        direct_persist: true,
      },
    }, { onConflict: 'user_id, source_table, source_id' });

    if (persistError && persistError.code !== '23505') {
      throw persistError;
    }

    workerLogger.info({
      sourceId, userId, category, richness, sourceTable,
      contentLength: content.length,
    }, `✅ [${this.serviceType}] Persisted to data_signals (direct)`);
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
  // METADATA HELPERS
  // ============================================================================

  private metadataToColumns(tableMeta: TableMetadata): TableSchema['columns'] {
    return tableMeta.columns || [];
  }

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
      table: tableConfig?.tableName,
      service: this.serviceType,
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
        status: 'error',
        error: err.message?.substring(0, 200),
      });
      throw err;
    } finally {
      await this.adapter.disconnect();
    }
  }

  // ============================================================================
  // DISCOVERY
  // ============================================================================

  protected async handleDiscovery(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId, connectionId }, `🔍 [${this.serviceType}] Starting discovery...`);

    const tables = await this.adapter.discoverTables();

    workerLogger.info({
      userId, connectionId, tablesFound: tables.length,
    }, `📊 [${this.serviceType}] Discovery complete`);

    await this.updateCredentialMetadata(connectionId, {
      status: 'verified',
      discovered_at: new Date().toISOString(),
      tables_count: tables.length,
      total_estimated_rows: tables.reduce((sum, t) => sum + t.estimatedRows, 0),
      tables: this.tablesToMetadata(tables),
    });

    workerLogger.info({ userId, tablesFound: tables.length },
      `📋 [${this.serviceType}] Discovery complete. Waiting for user to select tables.`);
  }

  // ============================================================================
  // FULL SYNC (v3.2: fresh metadata + direct persist)
  // ============================================================================

  protected async handleFullSync(
    userId: string,
    connectionId: string,
    job: Job<PollingJobData>
  ): Promise<void> {
    // ── FRESH READ: avoid stale metadata from processJob ──
    const metadata = await this.getCredentialMetadata(connectionId);

    const allTables: TableMetadata[] = metadata?.tables || [];
    const selectedTables: string[] = metadata?.selected_tables || [];
    const syncConfig: Record<string, any> = metadata?.sync_config || {};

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
      `📦 [${this.serviceType}] Full sync — ${tablesToSync.length} selected tables...`);

    const freshnessDate = new Date();
    freshnessDate.setDate(freshnessDate.getDate() - LIMITS.DATA_FRESHNESS_DAYS);
    const freshnessDateStr = freshnessDate.toISOString().split('T')[0];

    let tablesProcessed = 0;
    let tablesFailed = 0;
    let totalDocuments = 0;
    let totalRowsIngested = 0;
    let globalRowBudget = LIMITS.MAX_TOTAL_ROWS;

    // Full sync DOES rediscover to refresh column info
    const fullTables = await this.adapter.discoverTables();
    const tableMap = new Map(fullTables.map(t => [t.tableName, t]));

    for (const tableMeta of tablesToSync) {
      if (globalRowBudget <= 0) break;

      const tableInfo = tableMap.get(tableMeta.name);
      if (!tableInfo) continue;

      const tableRowLimit = syncConfig[tableMeta.name]?.rowLimit || LIMITS.MAX_RECENT_ROWS_PER_TABLE;

      try {
        workerLogger.info({ tableName: tableMeta.name }, `📊 [${this.serviceType}] Profiling ${tableMeta.name}...`);

        const totalRows = await this.adapter.getRowCount(tableInfo.tableName, tableInfo.schema);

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

        const sampleRows = syncConfig[tableMeta.name]?.includeSampleRows !== false
          ? await this.adapter.getSampleRows(tableInfo.tableName, tableInfo.schema, LIMITS.SAMPLE_ROWS)
          : [];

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

        const profileDoc = this.generateTableProfile(
          tableInfo.tableName, tableInfo.schema, tableInfo.columns,
          aggregations, sampleRows, recentRows, totalRows
        );

        // ── v3.2: DIRECT PERSIST — bypass ingestion queue ──
        await this.persistToDataSignals(
          userId,
          this.stableSourceTable('profile', tableInfo.tableName),
          this.stableSourceId(userId, 'profile', tableInfo.tableName),
          profileDoc,
          {
            ingestion_source: `${this.serviceType}_polling`,
            job_type: 'table_profile',
            table_name: tableInfo.tableName,
            total_rows: totalRows,
            recent_rows_ingested: recentRows.length,
          }
        );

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

    const currentInterval = metadata?.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    await this.updateCredentialMetadata(connectionId, {
      last_full_sync: new Date().toISOString(),
      tables: this.tablesToMetadata(fullTables),
      last_sync_stats: {
        strategy: 'smart_profile',
        tables_processed: tablesProcessed,
        tables_failed: tablesFailed,
        documents_generated: totalDocuments,
        rows_ingested: totalRowsIngested,
        freshness_window_days: LIMITS.DATA_FRESHNESS_DAYS,
      },
      adaptive_interval_minutes: currentInterval,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await this.scheduleNextIncrementalSync(job.data, currentInterval);

    workerLogger.info({ userId, tablesProcessed, totalDocuments, totalRowsIngested },
      `✅ [${this.serviceType}] Full sync complete`);
  }

  // ============================================================================
  // INCREMENTAL SYNC (v3.2: fresh metadata + direct persist)
  // ============================================================================

  protected async handleIncrementalSync(
    userId: string,
    connectionId: string,
    job: Job<PollingJobData>
  ): Promise<void> {
    // ── FRESH READ ──
    const metadata = await this.getCredentialMetadata(connectionId);

    const tables: TableMetadata[] = metadata?.tables || [];
    const selectedTables: string[] = metadata?.selected_tables || [];
    const lastSync = metadata?.last_incremental_sync || metadata?.last_full_sync;

    if (!lastSync) {
      return this.handleFullSync(userId, connectionId, job);
    }

    const tablesWithTimestamp = tables.filter((t: TableMetadata) =>
      t.has_timestamp && t.timestamp_column && selectedTables.includes(t.name)
    );

    if (tablesWithTimestamp.length === 0) {
      return this.handleFullSync(userId, connectionId, job);
    }

    const hasColumnInfo = tablesWithTimestamp.some(t => t.columns && t.columns.length > 0);
    if (!hasColumnInfo) {
      workerLogger.info({ userId },
        `🔄 [${this.serviceType}] No column info in metadata (pre-v3.0). Running full sync to populate.`);
      return this.handleFullSync(userId, connectionId, job);
    }

    workerLogger.info({ userId, tablesCount: tablesWithTimestamp.length, since: lastSync },
      `🔄 [${this.serviceType}] Incremental sync — ${tablesWithTimestamp.length} tables (using cached metadata)...`);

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
          workerLogger.debug({ tableName: tableMeta.name },
            `⏭️ [${this.serviceType}] No changes in ${tableMeta.name} — skipping`);
          continue;
        }

        tablesChecked++;
        const columns = this.metadataToColumns(tableMeta);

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

          const totalRows = await this.adapter.getRowCount(tableMeta.name, tableMeta.schema);

          let aggregations = '';
          if (columns.length > 0) {
            try {
              aggregations = await this.adapter.getTableAggregations(
                tableMeta.name, columns, tableMeta.schema
              );
            } catch { aggregations = '(Unavailable)'; }
          }

          const sampleRows = await this.adapter.getSampleRows(
            tableMeta.name, tableMeta.schema, LIMITS.SAMPLE_ROWS
          );

          const profileDoc = this.generateTableProfile(
            tableMeta.name, tableMeta.schema, columns,
            aggregations, sampleRows, recentRows, totalRows
          );

          // ── v3.2: DIRECT PERSIST ──
          await this.persistToDataSignals(
            userId,
            this.stableSourceTable('profile', tableMeta.name),
            this.stableSourceId(userId, 'profile', tableMeta.name),
            profileDoc,
            {
              ingestion_source: `${this.serviceType}_polling`,
              job_type: 'incremental_profile',
              table_name: tableMeta.name,
              changes: recentRows.length,
            }
          );

          totalChanges += recentRows.length;
        }
      } catch (err: any) {
        workerLogger.error({
          tableName: tableMeta.name,
          error: err.message?.substring(0, 200),
        }, `❌ [${this.serviceType}] Incremental sync failed for table`);
      }
    }

    // ── ADAPTIVE BACKOFF ──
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
      }, `📊 [${this.serviceType}] Adaptive: ${newStreak.count} consecutive ${newStreak.type} → interval ${currentInterval}min → ${newInterval}min`);
    }

    await this.updateCredentialMetadata(connectionId, {
      last_incremental_sync: new Date().toISOString(),
      last_incremental_changes: totalChanges,
      adaptive_interval_minutes: newInterval,
      sync_streak: newStreak,
    });

    await this.scheduleNextIncrementalSync(job.data, newInterval);

    workerLogger.info({
      userId, totalChanges, tablesChecked, tablesSkipped, nextIntervalMin: newInterval,
    }, `✅ [${this.serviceType}] Incremental sync complete — ${totalChanges} changes, ${tablesSkipped} skipped, next in ${newInterval}min`);
  }

  // ============================================================================
  // CLEANUP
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

  protected async scheduleNextIncrementalSync(
    jobData: PollingJobData, intervalMinutes?: number
  ): Promise<void> {
    const effectiveInterval = intervalMinutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const delayMs = effectiveInterval * 60 * 1000;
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
        intervalMinutes: effectiveInterval,
      }, `⏰ [${this.serviceType}] Next incremental sync in ${effectiveInterval}min`);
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
  // LEGACY HANDLERS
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
    userId: string, connectionId: string,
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
    userId: string, connectionId: string, tableName: string,
    rows: Record<string, any>[], isInitialLoad: boolean
  ): Promise<void> {
    const persistenceTable = `${this.serviceType}_${tableName.toLowerCase()}`.replace(/[^a-z0-9_]/g, '_');

    for (const row of rows) {
      const rowId = this.adapter.getRowId(row, tableName);

      await getPersistenceQueue().add('persist', {
        table: persistenceTable,
        record: {
          user_id: userId, connection_id: connectionId,
          source_table: tableName, row_id: rowId,
          row_data: row, synced_at: new Date().toISOString(),
        },
        upsertKeys: ['connection_id', 'source_table', 'row_id'],
      });

      await this.persistToDataSignals(
        userId, persistenceTable, rowId,
        this.generateRowMarkdown(tableName, row),
        {
          ingestion_source: `${this.serviceType}_polling`,
          connection_id: connectionId,
          table_name: tableName,
          is_initial_load: isInitialLoad,
        }
      );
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