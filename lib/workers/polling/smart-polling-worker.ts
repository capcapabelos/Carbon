// lib/workers/polling/smart-polling-worker.ts
/**
 * Smart Database Polling Worker (Generic)
 * 
 * REEMPLAZA: database-polling-worker.ts (viejo, row-by-row dump)
 * REEMPLAZA: supabase-polling-worker.ts (roto, refs inexistentes)
 * COMPLEMENTA: oracle-polling-worker.ts (sigue activo para Oracle)
 * 
 * Este worker es GENÉRICO — usa la interfaz DatabaseAdapter para
 * soportar cualquier base de datos: PostgreSQL, MySQL, SQL Server, Supabase.
 * 
 * ESTRATEGIA DE INGESTA INTELIGENTE:
 * 1. SCHEMA SUMMARY → Estructura completa de la DB
 * 2. TABLE PROFILES → Estadísticas + aggregations + recent data
 * 3. LÍMITES → Max 50 tablas, 100 rows/tabla, 10K rows total
 * 4. DEDUPLICACIÓN → sourceIds estables (no dependen del credentialId)
 * 5. ACTUALIZACIÓN → Incremental sync cada 6h
 * 6. LIMPIEZA → Al desconectar, borra data_signals asociados
 */

import { Worker, Job, Queue } from 'bullmq';
import { createRedisConnection, getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

import type { DatabaseAdapter, TableInfo, ColumnInfo } from '@/lib/workers/adapters/types';
import { PostgreSQLAdapter } from '@/lib/workers/adapters/database/postgresql-adapter';
import { MySQLAdapter } from '@/lib/workers/adapters/database/mysql-adapter';
import { SQLServerAdapter } from '@/lib/workers/adapters/database/sqlserver-adapter';
import { SupabaseAdapter } from '@/lib/workers/adapters/database/supabase-adapter';

// ============================================================================
// SUPABASE ADMIN
// ============================================================================

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// CONSTANTS
// ============================================================================

const DATA_INGESTION_QUEUE = 'data-ingestion';

const LIMITS = {
  MAX_TABLES: 50,
  MAX_RECENT_ROWS_PER_TABLE: 100,
  MAX_TOTAL_ROWS: 10_000,
  DATA_FRESHNESS_DAYS: 90,
  MAX_TABLES_AUTO_SYNC: 20,
  SAMPLE_ROWS: 5,
  INCREMENTAL_INTERVAL_HOURS: 6,
};

// ============================================================================
// TYPES
// ============================================================================

interface PollingJobData {
  credentialId: string;
  userId: string;
  serviceType: string; // 'postgresql', 'mysql', 'supabase', 'sqlserver'
  jobType: 'discovery' | 'full_sync' | 'incremental_sync' | 'sync_table' | 'cleanup';
  tableName?: string;
  triggeredAt: string;
}

// ============================================================================
// ADAPTER FACTORY
// ============================================================================

function createAdapter(serviceType: string): DatabaseAdapter {
  switch (serviceType) {
    case 'postgresql':
      return new PostgreSQLAdapter();
    case 'supabase':
      // Supabase uses REST API via @supabase/supabase-js (host + serviceRole)
      return new SupabaseAdapter();
    case 'mysql':
      return new MySQLAdapter();
    case 'sqlserver':
      return new SQLServerAdapter();
    default:
      throw new Error(`No adapter for service type: ${serviceType}`);
  }
}

function getQueueName(serviceType: string): string {
  return `${serviceType}-polling`;
}

// ============================================================================
// STABLE SOURCE IDS (no credentialId dependency)
// ============================================================================

function stableSourceId(userId: string, serviceType: string, docType: 'schema' | 'profile', tableName?: string): string {
  if (docType === 'schema') return `${serviceType}:${userId}:schema`;
  return `${serviceType}:${userId}:profile:${tableName}`;
}

function stableSourceTable(serviceType: string, docType: 'schema' | 'profile', tableName?: string): string {
  if (docType === 'schema') return `${serviceType}_schema`;
  return `${serviceType}_profile_${tableName!.toLowerCase()}`;
}

// ============================================================================
// HELPERS
// ============================================================================

function decryptCredentials(encryptedData: any): Record<string, any> {
  if (!encryptedData || !encryptedData.data) throw new Error('Invalid encrypted data');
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

async function updateCredentialStatus(
  credentialId: string, status: 'verified' | 'error',
  extraMetadata: Record<string, any> = {}, errorMessage?: string,
): Promise<void> {
  const { data: current } = await supabaseAdmin
    .from('user_credentials').select('metadata').eq('id', credentialId).single();
  const newMetadata = {
    ...(current?.metadata || {}), ...extraMetadata, status,
    last_status_check: new Date().toISOString(),
    ...(errorMessage ? { error: errorMessage } : { error: null }),
  };
  await supabaseAdmin.from('user_credentials').update({ metadata: newMetadata }).eq('id', credentialId);
}

function getFriendlyError(serviceType: string, message: string): string {
  // Generic errors
  if (message.includes('ECONNREFUSED')) return `No se pudo conectar al servidor. Verifica host y puerto.`;
  if (message.includes('ETIMEDOUT') || message.includes('timeout')) return `Conexión agotada. El servidor podría estar inaccesible.`;
  if (message.includes('password') || message.includes('authentication')) return `Credenciales incorrectas. Verifica usuario y contraseña.`;
  if (message.includes('does not exist') || message.includes('Unknown database')) return `Base de datos no encontrada. Verifica el nombre.`;
  if (message.includes('SSL') || message.includes('ssl')) return `Error de SSL. Intenta activar/desactivar SSL en la configuración.`;
  if (message.includes('decrypt') || message.includes('cipher')) return `Error al descifrar credenciales. Reconecta desde integraciones.`;
  return message.length > 200 ? message.substring(0, 200) + '...' : message;
}

// ============================================================================
// DATA INGESTION QUEUE
// ============================================================================

let dataIngestionQueue: Queue | null = null;

function getDataIngestionQueue(): Queue {
  if (!dataIngestionQueue) {
    dataIngestionQueue = new Queue(DATA_INGESTION_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: { removeOnComplete: 100, removeOnFail: 50, attempts: 3, backoff: { type: 'exponential', delay: 3000 } },
    });
  }
  return dataIngestionQueue;
}

// ============================================================================
// DOCUMENT GENERATORS
// ============================================================================

function generateSchemaDocument(serviceType: string, dbInfo: any, tables: TableInfo[]): string {
  const lines = [
    `# ${serviceType.charAt(0).toUpperCase() + serviceType.slice(1)} Database Schema`,
    ``, `**Database:** ${dbInfo.serviceName}`, `**Version:** ${dbInfo.version}`,
    `**Tables:** ${tables.length}`, `**Last Scanned:** ${new Date().toISOString()}`,
    ``, `## Tables`,
  ];

  for (const table of tables) {
    lines.push(``, `### ${table.tableName}`);
    lines.push(`- **Schema:** ${table.schema}`, `- **Estimated Rows:** ${table.estimatedRows.toLocaleString()}`, `- **Columns:** ${table.columns.length}`);
    if (table.hasTimestampColumn) lines.push(`- **Timestamp Column:** ${table.suggestedTimestampColumn}`);
    lines.push(`- **Structure:**`);
    for (const col of table.columns) {
      const pk = col.isPrimaryKey ? ' 🔑' : '';
      const nullable = col.nullable ? '' : ' NOT NULL';
      lines.push(`  - \`${col.name}\` ${col.type}${nullable}${pk}`);
    }
  }

  // Detect relationships by naming
  const fkHints: string[] = [];
  for (const table of tables) {
    for (const col of table.columns) {
      const colLower = col.name.toLowerCase();
      if (colLower.endsWith('_id') && !col.isPrimaryKey) {
        const refTable = colLower.replace('_id', '');
        const match = tables.find(t =>
          t.tableName.toLowerCase() === refTable || t.tableName.toLowerCase() === refTable + 's'
        );
        if (match) fkHints.push(`- ${table.tableName}.${col.name} → ${match.tableName}`);
      }
    }
  }
  if (fkHints.length > 0) { lines.push(``, `## Detected Relationships`); fkHints.forEach(h => lines.push(h)); }

  return lines.join('\n');
}

function generateTableProfile(
  tableName: string, schema: string, columns: ColumnInfo[],
  aggregations: string, sampleRows: Record<string, any>[],
  recentRows: Record<string, any>[], totalRows: number
): string {
  const lines = [
    `# Table Profile: ${tableName}`,
    ``, `**Schema:** ${schema}`, `**Total Rows:** ${totalRows.toLocaleString()}`,
    `**Columns:** ${columns.length}`, `**Profiled At:** ${new Date().toISOString()}`,
    ``, `## Statistics`, aggregations,
  ];

  if (sampleRows.length > 0) {
    lines.push(``, `## Sample Data (${sampleRows.length} rows)`);
    for (let i = 0; i < sampleRows.length; i++) {
      lines.push(`**Row ${i + 1}:**`);
      for (const [key, value] of Object.entries(sampleRows[i])) {
        if (value != null) lines.push(`- ${key}: ${String(value).substring(0, 150)}`);
      }
    }
  }

  if (recentRows.length > 0) {
    lines.push(``, `## Most Recent Data (${recentRows.length} rows)`);
    for (let i = 0; i < Math.min(recentRows.length, 20); i++) {
      lines.push(`**Row ${i + 1}:**`);
      for (const [key, value] of Object.entries(recentRows[i])) {
        if (value != null) lines.push(`- ${key}: ${String(value).substring(0, 150)}`);
      }
    }
    if (recentRows.length > 20) lines.push(`_(... and ${recentRows.length - 20} more recent rows)_`);
  }

  return lines.join('\n');
}

// ============================================================================
// SCHEDULING
// ============================================================================

async function scheduleNextIncrementalSync(jobData: PollingJobData): Promise<void> {
  const delayMs = LIMITS.INCREMENTAL_INTERVAL_HOURS * 60 * 60 * 1000;
  const queueName = getQueueName(jobData.serviceType);
  const queue = new Queue(queueName, { connection: getRedisConnection() });
  const jobId = `${jobData.serviceType}-incremental-${jobData.credentialId}`;

  try {
    await queue.add(jobId, {
      ...jobData, jobType: 'incremental_sync',
      triggeredAt: new Date(Date.now() + delayMs).toISOString(),
    }, { delay: delayMs, jobId, priority: 3, removeOnComplete: true });

    workerLogger.info({
      serviceType: jobData.serviceType,
      nextSync: new Date(Date.now() + delayMs).toISOString(),
    }, `⏰ [${jobData.serviceType}] Next incremental sync scheduled`);
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.warn({ error: err.message }, `⚠️ [${jobData.serviceType}] Failed to schedule incremental`);
    }
  }
}

// ============================================================================
// CLEANUP
// ============================================================================

async function handleCleanup(jobData: PollingJobData): Promise<void> {
  const { userId, serviceType } = jobData;
  workerLogger.info({ userId, serviceType }, `🧹 [${serviceType}] Cleaning up data_signals...`);

  const { data: signals } = await supabaseAdmin
    .from('data_signals')
    .select('id')
    .eq('user_id', userId)
    .like('source_id', `${serviceType}:${userId}:%`);

  if (signals && signals.length > 0) {
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }
    workerLogger.info({ userId, serviceType, deleted: signals.length }, `✅ [${serviceType}] Cleaned up`);
  }
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processPollingJob(job: Job<PollingJobData>): Promise<void> {
  const { credentialId, userId, serviceType, jobType, tableName } = job.data;

  workerLogger.info({ jobId: job.id, serviceType, jobType }, `🔄 [${serviceType}] Starting ${jobType}`);

  // Cleanup doesn't need DB connection
  if (jobType === 'cleanup') { await handleCleanup(job.data); return; }

  // Verify credential exists
  const { data: credRecord, error: credError } = await supabaseAdmin
    .from('user_credentials')
    .select('encrypted_data, metadata')
    .eq('id', credentialId).eq('user_id', userId).single();

  if (credError || !credRecord) {
    workerLogger.info({ credentialId }, `[${serviceType}] Credential deleted, skipping`);
    return;
  }

  const credentials = decryptCredentials(credRecord.encrypted_data);
  const adapter = createAdapter(serviceType);

  try {
    await adapter.connect(credentials);
    await updateCredentialStatus(credentialId, 'verified');

    switch (jobType) {
      case 'discovery':
        await handleDiscovery(adapter, job.data, serviceType);
        break;
      case 'full_sync':
        await handleSmartSync(adapter, job.data, credRecord.metadata, job, serviceType);
        break;
      case 'sync_table':
        if (!tableName) throw new Error('tableName required');
        await handleSingleTableProfile(adapter, job.data, tableName, serviceType);
        break;
      case 'incremental_sync':
        await handleIncrementalSync(adapter, job.data, credRecord.metadata, job, serviceType);
        break;
    }
  } catch (err: any) {
    await updateCredentialStatus(credentialId, 'error', {}, getFriendlyError(serviceType, err.message));
    throw err;
  } finally {
    await adapter.disconnect();
  }
}

// ============================================================================
// DISCOVERY
// ============================================================================

async function handleDiscovery(adapter: DatabaseAdapter, jobData: PollingJobData, serviceType: string): Promise<void> {
  const { credentialId, userId } = jobData;
  workerLogger.info({ userId, serviceType }, `🔍 [${serviceType}] Discovery...`);

  let dbInfo;
  try { dbInfo = await adapter.getDatabaseInfo(); }
  catch { dbInfo = { version: 'Unknown', serviceName: 'Unknown', instanceName: 'Unknown' }; }

  const tables = await adapter.discoverTables();

  workerLogger.info({ userId, serviceType, tablesFound: tables.length }, `✅ [${serviceType}] Discovery complete`);

  await updateCredentialStatus(credentialId, 'verified', {
    discovered_at: new Date().toISOString(), database_info: dbInfo,
    tables_count: tables.length,
    total_estimated_rows: tables.reduce((sum, t) => sum + t.estimatedRows, 0),
    tables: tables.map(t => ({
      name: t.tableName, schema: t.schema, rows: t.estimatedRows,
      has_timestamp: t.hasTimestampColumn, timestamp_column: t.suggestedTimestampColumn,
      columns_count: t.columns.length,
    })),
  });

  // Schema info is stored in credential metadata — NOT in data_signals.
  // Only actual business data from selected tables goes to data_signals.
  
  // ⛔ NO auto-enqueue full_sync anymore.
  // User must select tables first via PUT /api/integrations/[service]/tables
  // That endpoint will enqueue the full_sync with selected_tables in metadata.
  workerLogger.info({ userId, serviceType, tablesFound: tables.length },
    `📋 [${serviceType}] Discovery complete. Waiting for user to select tables.`);
}

// ============================================================================
// SMART SYNC
// ============================================================================

async function handleSmartSync(
  adapter: DatabaseAdapter, jobData: PollingJobData,
  metadata: any, job: Job<PollingJobData>, serviceType: string
): Promise<void> {
  const { credentialId, userId } = jobData;
  const allTables = metadata?.tables || [];
  const selectedTables: string[] = metadata?.selected_tables || [];
  const syncConfig: Record<string, any> = metadata?.sync_config || {};

  // ── FILTER: Only sync user-selected tables ──
  // If no tables selected yet, skip sync entirely
  if (selectedTables.length === 0) {
    workerLogger.info({ userId, serviceType },
      `⏸️ [${serviceType}] No tables selected by user. Skipping sync.`);
    return;
  }

  const tablesToSync = allTables.filter((t: any) => selectedTables.includes(t.name));
  if (tablesToSync.length === 0) {
    workerLogger.info({ userId, serviceType },
      `⏸️ [${serviceType}] Selected tables not found in discovery. Skipping sync.`);
    return;
  }

  workerLogger.info({ userId, serviceType, tablesCount: tablesToSync.length, selected: selectedTables },
    `📦 [${serviceType}] Smart sync — ${tablesToSync.length} selected tables...`);

  const freshnessDate = new Date();
  freshnessDate.setDate(freshnessDate.getDate() - LIMITS.DATA_FRESHNESS_DAYS);
  const freshnessDateStr = freshnessDate.toISOString().split('T')[0];

  let tablesProcessed = 0, tablesFailed = 0, totalDocuments = 0, totalRowsIngested = 0;
  let globalRowBudget = LIMITS.MAX_TOTAL_ROWS;

  const fullTables = await adapter.discoverTables();
  const tableMap = new Map(fullTables.map(t => [t.tableName, t]));

  // Detect removed tables → clean stale data_signals
  const currentTableNames = new Set(fullTables.map(t => t.tableName));
  const removedTables = allTables.filter((t: any) => !currentTableNames.has(t.name));
  for (const removed of removedTables) {
    await supabaseAdmin.from('data_signals').delete()
      .eq('user_id', userId)
      .eq('source_id', stableSourceId(userId, serviceType, 'profile', removed.name));
  }

  for (const tableMeta of tablesToSync) {
    if (globalRowBudget <= 0) break;
    const tableInfo = tableMap.get(tableMeta.name);
    if (!tableInfo) continue;

    // Per-table row limit from user's sync config
    const tableRowLimit = syncConfig[tableMeta.name]?.rowLimit || LIMITS.MAX_RECENT_ROWS_PER_TABLE;

    try {
      const totalRows = await adapter.getRowCount(tableInfo.tableName, tableInfo.schema);

      let aggregations = '';
      if (syncConfig[tableMeta.name]?.includeAggregations !== false) {
        try { aggregations = await adapter.getTableAggregations(tableInfo.tableName, tableInfo.columns, tableInfo.schema); }
        catch (err: any) { aggregations = `(Aggregation failed: ${err.message?.substring(0, 100)})`; }
      }

      const sampleRows = syncConfig[tableMeta.name]?.includeSampleRows !== false
        ? await adapter.getSampleRows(tableInfo.tableName, tableInfo.schema, LIMITS.SAMPLE_ROWS)
        : [];

      const rowBudgetForTable = Math.min(tableRowLimit, globalRowBudget);
      const recentRows = await adapter.fetchRecentRows({
        tableName: tableInfo.tableName, schema: tableInfo.schema, limit: rowBudgetForTable,
        timestampColumn: tableInfo.suggestedTimestampColumn,
        freshnessDate: tableInfo.hasTimestampColumn ? freshnessDateStr : undefined,
      });

      globalRowBudget -= recentRows.length;
      totalRowsIngested += recentRows.length;

      const profileDoc = generateTableProfile(
        tableInfo.tableName, tableInfo.schema, tableInfo.columns,
        aggregations, sampleRows, recentRows, totalRows
      );

      await getDataIngestionQueue().add('ingest', {
        userId,
        sourceTable: stableSourceTable(serviceType, 'profile', tableInfo.tableName),
        sourceId: stableSourceId(userId, serviceType, 'profile', tableInfo.tableName),
        content: profileDoc,
        metadata: {
          ingestion_source: `${serviceType}_polling`, job_type: 'table_profile',
          table_name: tableInfo.tableName, total_rows: totalRows,
          recent_rows_ingested: recentRows.length,
        },
      });

      totalDocuments++;
      tablesProcessed++;
      await job.updateProgress(Math.floor((tablesProcessed / tablesToSync.length) * 100));
    } catch (err: any) {
      tablesFailed++;
      workerLogger.error({ tableName: tableInfo.tableName, error: err.message?.substring(0, 200) }, `❌ [${serviceType}] Failed`);
    }
  }

  await updateCredentialStatus(credentialId, 'verified', {
    last_full_sync: new Date().toISOString(),
    last_sync_stats: {
      strategy: 'smart_profile', tables_processed: tablesProcessed, tables_failed: tablesFailed,
      documents_generated: totalDocuments, rows_ingested: totalRowsIngested,
      freshness_window_days: LIMITS.DATA_FRESHNESS_DAYS,
    },
  });

  await scheduleNextIncrementalSync(jobData);

  workerLogger.info({ userId, serviceType, tablesProcessed, totalDocuments, totalRowsIngested }, `✅ [${serviceType}] Smart sync complete`);
}

// ============================================================================
// SINGLE TABLE PROFILE
// ============================================================================

async function handleSingleTableProfile(adapter: DatabaseAdapter, jobData: PollingJobData, tableName: string, serviceType: string): Promise<void> {
  const { userId } = jobData;
  const fullTables = await adapter.discoverTables();
  const tableInfo = fullTables.find(t => t.tableName === tableName);
  if (!tableInfo) throw new Error(`Table ${tableName} not found`);

  const totalRows = await adapter.getRowCount(tableName, tableInfo.schema);
  const aggregations = await adapter.getTableAggregations(tableName, tableInfo.columns, tableInfo.schema);
  const sampleRows = await adapter.getSampleRows(tableName, tableInfo.schema, LIMITS.SAMPLE_ROWS);
  const recentRows = await adapter.fetchRecentRows({
    tableName, schema: tableInfo.schema, limit: LIMITS.MAX_RECENT_ROWS_PER_TABLE,
    timestampColumn: tableInfo.suggestedTimestampColumn,
  });

  const profileDoc = generateTableProfile(tableName, tableInfo.schema, tableInfo.columns, aggregations, sampleRows, recentRows, totalRows);

  await getDataIngestionQueue().add('ingest', {
    userId,
    sourceTable: stableSourceTable(serviceType, 'profile', tableName),
    sourceId: stableSourceId(userId, serviceType, 'profile', tableName),
    content: profileDoc,
    metadata: { ingestion_source: `${serviceType}_polling`, job_type: 'table_profile', table_name: tableName, total_rows: totalRows },
  });
}

// ============================================================================
// INCREMENTAL SYNC
// ============================================================================

async function handleIncrementalSync(
  adapter: DatabaseAdapter, jobData: PollingJobData,
  metadata: any, job: Job<PollingJobData>, serviceType: string
): Promise<void> {
  const { credentialId, userId } = jobData;
  const tables = metadata?.tables || [];
  const selectedTables: string[] = metadata?.selected_tables || [];
  const lastSync = metadata?.last_incremental_sync || metadata?.last_full_sync;

  if (!lastSync) return handleSmartSync(adapter, jobData, metadata, job, serviceType);

  // Only sync selected tables that have timestamps
  const tablesWithTimestamp = tables.filter((t: any) =>
    t.has_timestamp && t.timestamp_column && selectedTables.includes(t.name)
  );
  if (tablesWithTimestamp.length === 0) return handleSmartSync(adapter, jobData, metadata, job, serviceType);

  let totalChanges = 0;
  const fullTables = await adapter.discoverTables();
  const tableMap = new Map(fullTables.map(t => [t.tableName, t]));

  for (const tableMeta of tablesWithTimestamp) {
    try {
      const tableInfo = tableMap.get(tableMeta.name);
      if (!tableInfo) continue;

      const recentRows = await adapter.fetchRecentRows({
        tableName: tableMeta.name, schema: tableInfo.schema,
        limit: LIMITS.MAX_RECENT_ROWS_PER_TABLE,
        timestampColumn: tableMeta.timestamp_column,
        freshnessDate: lastSync.split('T')[0],
      });

      if (recentRows.length > 0) {
        const totalRows = await adapter.getRowCount(tableMeta.name, tableInfo.schema);
        let aggregations = '';
        try { aggregations = await adapter.getTableAggregations(tableMeta.name, tableInfo.columns, tableInfo.schema); }
        catch { aggregations = '(Unavailable)'; }

        const sampleRows = await adapter.getSampleRows(tableMeta.name, tableInfo.schema, LIMITS.SAMPLE_ROWS);
        const profileDoc = generateTableProfile(tableMeta.name, tableInfo.schema, tableInfo.columns, aggregations, sampleRows, recentRows, totalRows);

        await getDataIngestionQueue().add('ingest', {
          userId,
          sourceTable: stableSourceTable(serviceType, 'profile', tableMeta.name),
          sourceId: stableSourceId(userId, serviceType, 'profile', tableMeta.name),
          content: profileDoc,
          metadata: { ingestion_source: `${serviceType}_polling`, job_type: 'incremental_profile', table_name: tableMeta.name, changes: recentRows.length },
        });

        totalChanges += recentRows.length;
      }
    } catch (err: any) {
      workerLogger.error({ tableName: tableMeta.name, error: err.message?.substring(0, 200) }, `❌ [${serviceType}] Incremental failed`);
    }
  }

  await updateCredentialStatus(credentialId, 'verified', {
    last_incremental_sync: new Date().toISOString(),
    last_incremental_changes: totalChanges,
  });

  await scheduleNextIncrementalSync(jobData);
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

/**
 * Creates a smart polling worker for a specific service type.
 * Each service type gets its own queue and worker.
 */
export function createSmartPollingWorker(serviceType: string): Worker {
  const queueName = getQueueName(serviceType);

  const worker = new Worker(queueName, processPollingJob, {
    connection: createRedisConnection(),
    concurrency: parseInt(process.env.POLLING_CONCURRENCY || '2', 10),
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, serviceType, jobType: job.data.jobType }, `✅ [${serviceType}] Job completed`);
  });
  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, serviceType, error: err.message?.substring(0, 200) }, `❌ [${serviceType}] Job failed`);
  });
  worker.on('error', (err) => {
    workerLogger.error({ error: err.message, serviceType }, `[${serviceType}] Worker error`);
  });

  workerLogger.info({ serviceType, queueName }, `🚀 [${serviceType}] Smart polling worker started`);
  return worker;
}

/**
 * Start smart polling workers for all supported SQL databases.
 * Oracle has its own dedicated worker (oracle-polling-worker.ts).
 */
export function startAllSmartPollingWorkers(): Worker[] {
  const services = ['postgresql', 'mysql', 'supabase', 'sqlserver'];
  workerLogger.info({ services }, '🚀 Starting all smart polling workers...');
  return services.map(service => createSmartPollingWorker(service));
}

export default { createSmartPollingWorker, startAllSmartPollingWorkers };