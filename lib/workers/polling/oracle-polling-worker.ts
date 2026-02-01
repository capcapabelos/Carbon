// lib/workers/polling/oracle-polling-worker.ts
/**
 * Oracle Polling Worker
 * 
 * Procesa jobs de:
 * - discovery: Lista tablas de la base de datos
 * - full_sync: Descarga toda la data de las tablas seleccionadas
 * - incremental_sync: Solo cambios desde última vez
 * - sync_table: Sync de una tabla específica
 * 
 * Flujo:
 * 1. UI conecta Oracle → API guarda credenciales + encola discovery
 * 2. Este worker procesa discovery → Lista tablas
 * 3. Auto-encola full_sync si hay pocas tablas
 * 4. full_sync → Por cada tabla, genera markdown → Data Ingestion Queue
 * 5. Data Ingestion Worker → Extrae entidades → data_signals
 */

import { Worker, Job, Queue } from 'bullmq';
// FIX: import from @/lib/queues/redis instead of @/lib/redis
import { createRedisConnection, getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// ============================================================================
// ORACLE ADAPTER TYPES (inline — eliminates ./adapters/oracle-adapter dep)
// ============================================================================

export interface OracleCredentials {
  host: string;
  port: number;
  serviceName?: string;
  sid?: string;
  user: string;
  password: string;
  connectionString?: string;
  schema?: string;
}

interface TableInfo {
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

interface FetchResult {
  rows: Record<string, any>[];
  lastValue: string | number | null;
  hasMore: boolean;
}

// ============================================================================
// ORACLE ADAPTER (inline)
// ============================================================================

const TIMESTAMP_PATTERNS = [
  'updated_at', 'modified_at', 'last_modified', 'modification_date',
  'update_date', 'changed_at', 'modified_date', 'last_updated',
  'updated_date', 'modify_date', 'last_change', 'change_date',
  'created_at', 'creation_date', 'create_date', 'inserted_at',
];

class OracleAdapter {
  private connection: any = null;
  private oracledb: any = null;

  private buildConnectionString(creds: OracleCredentials): string {
    if (creds.connectionString) return creds.connectionString;
    const host = creds.host || 'localhost';
    const port = creds.port || 1521;
    if (creds.serviceName) return `${host}:${port}/${creds.serviceName}`;
    if (creds.sid) {
      return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${creds.sid})))`;
    }
    return `${host}:${port}/ORCL`;
  }

  async connect(credentials: OracleCredentials): Promise<void> {
    this.oracledb = await import('oracledb');
    try { this.oracledb.default.initOracleClient?.(); } catch { /* thin mode */ }
    this.oracledb.default.outFormat = this.oracledb.default.OUT_FORMAT_OBJECT;
    this.oracledb.default.autoCommit = true;

    this.connection = await this.oracledb.default.getConnection({
      user: credentials.user,
      password: credentials.password,
      connectionString: this.buildConnectionString(credentials),
    });

    workerLogger.info({ host: credentials.host }, '[Oracle] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.connection) {
      try { await this.connection.close(); } catch { /* ignore */ }
      this.connection = null;
    }
  }

  async getDatabaseInfo(): Promise<{ version: string; serviceName: string; instanceName: string }> {
    const result = await this.connection.execute(
      `SELECT banner AS version FROM v$version WHERE ROWNUM = 1`
    );
    const instanceResult = await this.connection.execute(
      `SELECT SYS_CONTEXT('USERENV','SERVICE_NAME') AS service_name, 
              SYS_CONTEXT('USERENV','INSTANCE_NAME') AS instance_name 
       FROM DUAL`
    );
    return {
      version: result.rows?.[0]?.VERSION || 'Unknown',
      serviceName: instanceResult.rows?.[0]?.SERVICE_NAME || 'Unknown',
      instanceName: instanceResult.rows?.[0]?.INSTANCE_NAME || 'Unknown',
    };
  }

  async discoverTables(schema?: string): Promise<TableInfo[]> {
    const owner = schema?.toUpperCase() || this.connection?.user?.toUpperCase() || 'SYSTEM';

    const tablesResult = await this.connection.execute(
      `SELECT t.TABLE_NAME, t.OWNER, NVL(t.NUM_ROWS, 0) AS ESTIMATED_ROWS
       FROM ALL_TABLES t
       WHERE t.OWNER = :schema
         AND t.TABLE_NAME NOT LIKE 'SYS_%'
         AND t.TABLE_NAME NOT LIKE 'MLOG$%'
         AND t.TABLE_NAME NOT LIKE 'RUPD$%'
         AND t.TABLE_NAME NOT LIKE 'BIN$%'
       ORDER BY t.NUM_ROWS DESC NULLS LAST`,
      { schema: owner }
    );

    const tables: TableInfo[] = [];

    for (const row of tablesResult.rows || []) {
      const tableName = row.TABLE_NAME;
      const tableOwner = row.OWNER;

      const columnsResult = await this.connection.execute(
        `SELECT c.COLUMN_NAME, c.DATA_TYPE, c.NULLABLE,
                CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
         FROM ALL_TAB_COLUMNS c
         LEFT JOIN (
           SELECT cc.COLUMN_NAME
           FROM ALL_CONS_COLUMNS cc
           JOIN ALL_CONSTRAINTS con ON cc.CONSTRAINT_NAME = con.CONSTRAINT_NAME AND cc.OWNER = con.OWNER
           WHERE con.CONSTRAINT_TYPE = 'P' AND con.OWNER = :owner AND con.TABLE_NAME = :tableName
         ) pk ON c.COLUMN_NAME = pk.COLUMN_NAME
         WHERE c.OWNER = :owner AND c.TABLE_NAME = :tableName
         ORDER BY c.COLUMN_ID`,
        { owner: tableOwner, tableName }
      );

      const columns = (columnsResult.rows || []).map((col: any) => ({
        name: col.COLUMN_NAME,
        type: col.DATA_TYPE,
        nullable: col.NULLABLE === 'Y',
        isPrimaryKey: col.IS_PK === 1,
      }));

      const timestampCols = columns.filter((c: any) =>
        (c.type.includes('DATE') || c.type.includes('TIMESTAMP')) &&
        TIMESTAMP_PATTERNS.some((p: string) => c.name.toLowerCase().includes(p))
      );

      const sequenceCols = columns.filter((c: any) =>
        c.isPrimaryKey && (c.type.includes('NUMBER') || c.type.includes('INTEGER'))
      );

      tables.push({
        tableName,
        schema: tableOwner,
        columns,
        estimatedRows: row.ESTIMATED_ROWS || 0,
        hasTimestampColumn: timestampCols.length > 0,
        suggestedTimestampColumn: timestampCols[0]?.name,
        hasSequenceColumn: sequenceCols.length > 0,
        suggestedSequenceColumn: sequenceCols[0]?.name,
      });
    }

    return tables;
  }

  async fetchRows(config: {
    tableName: string;
    schema?: string;
    limit?: number;
    offset?: number;
    timestampColumn?: string;
    lastTimestamp?: string;
  }): Promise<FetchResult> {
    const limit = config.limit || 1000;
    const qualifiedTable = config.schema
      ? `"${config.schema}"."${config.tableName}"`
      : `"${config.tableName}"`;

    let sql: string;
    let binds: Record<string, any> = {};

    if (config.timestampColumn && config.lastTimestamp) {
      sql = `SELECT * FROM ${qualifiedTable}
             WHERE "${config.timestampColumn}" > TO_TIMESTAMP(:lastTs, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
             ORDER BY "${config.timestampColumn}" ASC
             FETCH FIRST :limit ROWS ONLY`;
      binds = { lastTs: config.lastTimestamp, limit };
    } else if (config.offset !== undefined) {
      sql = `SELECT * FROM ${qualifiedTable}
             OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`;
      binds = { offset: config.offset, limit };
    } else {
      sql = `SELECT * FROM ${qualifiedTable}
             FETCH FIRST :limit ROWS ONLY`;
      binds = { limit };
    }

    const result = await this.connection.execute(sql, binds);
    const rows = result.rows || [];

    return {
      rows,
      lastValue: null,
      hasMore: rows.length >= limit,
    };
  }

  getRowId(row: Record<string, any>, tableName: string): string {
    const pkCandidates = ['ID', 'PK', `${tableName}_ID`, 'ROWID', 'OID'];
    for (const pk of pkCandidates) {
      if (row[pk] != null) return `${tableName}:${row[pk]}`;
      const key = Object.keys(row).find((k: string) => k.toUpperCase() === pk);
      if (key && row[key] != null) return `${tableName}:${row[key]}`;
    }
    const hash = crypto.createHash('md5').update(JSON.stringify(row)).digest('hex').substring(0, 12);
    return `${tableName}:hash_${hash}`;
  }

  generateRowMarkdown(tableName: string, row: Record<string, any>): string {
    const lines = [`## Oracle - ${tableName}`];
    for (const [key, value] of Object.entries(row)) {
      if (value != null) {
        const display = value instanceof Date
          ? value.toISOString()
          : typeof value === 'object'
            ? JSON.stringify(value).substring(0, 100)
            : String(value).substring(0, 200);
        lines.push(`- **${key}:** ${display}`);
      }
    }
    return lines.join('\n');
  }
}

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

const QUEUE_NAME = 'oracle-polling';
const DATA_INGESTION_QUEUE = 'data-ingestion';
const BATCH_SIZE = 1000;
const MAX_TABLES_AUTO_SYNC = 20;

// ============================================================================
// TYPES
// ============================================================================

interface OracleJobData {
  credentialId: string;
  userId: string;
  serviceType: 'oracle';
  jobType: 'discovery' | 'full_sync' | 'incremental_sync' | 'sync_table';
  tableName?: string;
  triggeredAt: string;
}

// ============================================================================
// DECRYPTION
// ============================================================================

function decryptCredentials(encryptedData: any): OracleCredentials {
  if (!encryptedData || !encryptedData.data) {
    throw new Error('Invalid encrypted data structure');
  }

  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || 
              process.env.NEXTAUTH_SECRET || 
              'default-dev-key-32-chars-long!!';
  
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = Buffer.from(encryptedData.iv, 'hex');
  const authTag = Buffer.from(encryptedData.authTag, 'hex');
  
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv);
  decipher.setAuthTag(authTag);
  
  let decrypted = decipher.update(encryptedData.data, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  
  return JSON.parse(decrypted);
}

// ============================================================================
// DATA INGESTION QUEUE
// ============================================================================

let dataIngestionQueue: Queue | null = null;

function getDataIngestionQueue(): Queue {
  if (!dataIngestionQueue) {
    dataIngestionQueue = new Queue(DATA_INGESTION_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 50,
        attempts: 3,
        backoff: { type: 'exponential', delay: 3000 },
      },
    });
  }
  return dataIngestionQueue;
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processOracleJob(job: Job<OracleJobData>): Promise<void> {
  const { credentialId, userId, jobType, tableName } = job.data;

  workerLogger.info({
    jobId: job.id,
    credentialId,
    userId,
    jobType,
    tableName,
  }, `🔄 [Oracle] Starting ${jobType} job`);

  // 1. Obtener credenciales
  const { data: credRecord, error: credError } = await supabaseAdmin
    .from('user_credentials')
    .select('encrypted_data, metadata')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (credError || !credRecord) {
    throw new Error(`Credentials not found: ${credError?.message || 'Unknown'}`);
  }

  // 2. Descifrar
  const credentials = decryptCredentials(credRecord.encrypted_data);

  // 3. Crear adapter y conectar
  const adapter = new OracleAdapter();

  try {
    await adapter.connect(credentials);

    // 4. Procesar según tipo de job
    switch (jobType) {
      case 'discovery':
        await handleDiscovery(adapter, job.data, credRecord.metadata);
        break;

      case 'full_sync':
        await handleFullSync(adapter, job.data, credRecord.metadata, job);
        break;

      case 'sync_table':
        if (!tableName) throw new Error('tableName required for sync_table');
        await handleSyncTable(adapter, job.data, tableName, job);
        break;

      case 'incremental_sync':
        await handleIncrementalSync(adapter, job.data, credRecord.metadata, job);
        break;

      default:
        workerLogger.warn({ jobType }, '[Oracle] Unknown job type');
    }

  } finally {
    await adapter.disconnect();
  }
}

// ============================================================================
// DISCOVERY HANDLER
// ============================================================================

async function handleDiscovery(
  adapter: OracleAdapter,
  jobData: OracleJobData,
  currentMetadata: any
): Promise<void> {
  const { credentialId, userId } = jobData;

  workerLogger.info({ userId }, '🔍 [Oracle] Starting discovery...');

  // Obtener info de la DB
  let dbInfo;
  try {
    dbInfo = await adapter.getDatabaseInfo();
    workerLogger.info({ dbInfo }, '📊 [Oracle] Database info');
  } catch (e) {
    dbInfo = { version: 'Unknown', serviceName: 'Unknown', instanceName: 'Unknown' };
  }

  // Descubrir tablas
  const tables = await adapter.discoverTables();

  workerLogger.info({
    userId,
    tablesFound: tables.length,
    // FIX: typed reduce parameters
    totalRows: tables.reduce((sum: number, t: TableInfo) => sum + t.estimatedRows, 0),
  }, '✅ [Oracle] Discovery complete');

  // Guardar en metadata de user_credentials
  const newMetadata = {
    ...currentMetadata,
    discovered_at: new Date().toISOString(),
    database_info: dbInfo,
    tables_count: tables.length,
    // FIX: typed reduce parameters
    total_estimated_rows: tables.reduce((sum: number, t: TableInfo) => sum + t.estimatedRows, 0),
    // FIX: typed map parameter
    tables: tables.map((t: TableInfo) => ({
      name: t.tableName,
      schema: t.schema,
      rows: t.estimatedRows,
      has_timestamp: t.hasTimestampColumn,
      timestamp_column: t.suggestedTimestampColumn,
      columns_count: t.columns.length,
    })),
  };

  await supabaseAdmin
    .from('user_credentials')
    .update({ metadata: newMetadata })
    .eq('id', credentialId);

  // Enviar resumen a Data Ingestion
  const summaryContent = generateDiscoverySummary(userId, dbInfo, tables);
  
  await getDataIngestionQueue().add('ingest', {
    userId,
    sourceTable: 'oracle_discovery',
    sourceId: credentialId,
    content: summaryContent,
    metadata: {
      ingestion_source: 'oracle_polling',
      job_type: 'discovery',
      tables_count: tables.length,
    },
  });

  // Auto-encolar full_sync si hay pocas tablas
  if (tables.length > 0 && tables.length <= MAX_TABLES_AUTO_SYNC) {
    workerLogger.info({
      userId,
      tablesCount: tables.length,
    }, `📤 [Oracle] Auto-enqueueing full sync (≤${MAX_TABLES_AUTO_SYNC} tables)`);

    const queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
    
    await queue.add(
      `oracle-full-sync-${credentialId}`,
      {
        ...jobData,
        jobType: 'full_sync',
      },
      {
        delay: 5000,
        priority: 2,
      }
    );
  } else if (tables.length > MAX_TABLES_AUTO_SYNC) {
    workerLogger.info({
      userId,
      tablesCount: tables.length,
    }, `⏸️ [Oracle] Too many tables. User should select which to sync.`);
  }
}

function generateDiscoverySummary(userId: string, dbInfo: any, tables: TableInfo[]): string {
  const lines = [
    `## Oracle Database Discovery`,
    ``,
    `**User:** ${userId}`,
    `**Discovered At:** ${new Date().toISOString()}`,
    `**Database Version:** ${dbInfo.version}`,
    `**Service Name:** ${dbInfo.serviceName}`,
    ``,
    `### Summary`,
    `- **Total Tables:** ${tables.length}`,
    `- **Total Estimated Rows:** ${tables.reduce((s: number, t: TableInfo) => s + t.estimatedRows, 0).toLocaleString()}`,
    `- **Tables with Timestamp:** ${tables.filter((t: TableInfo) => t.hasTimestampColumn).length}`,
    ``,
    `### Tables Found`,
  ];

  const sortedTables = [...tables].sort((a: TableInfo, b: TableInfo) => b.estimatedRows - a.estimatedRows);
  
  for (const table of sortedTables.slice(0, 10)) {
    const tsIcon = table.hasTimestampColumn ? '✓' : '✗';
    lines.push(`- **${table.tableName}**: ~${table.estimatedRows.toLocaleString()} rows [timestamp: ${tsIcon}]`);
  }

  if (tables.length > 10) {
    lines.push(``, `_... and ${tables.length - 10} more tables_`);
  }

  return lines.join('\n');
}

// ============================================================================
// FULL SYNC HANDLER
// ============================================================================

async function handleFullSync(
  adapter: OracleAdapter,
  jobData: OracleJobData,
  metadata: any,
  job: Job<OracleJobData>
): Promise<void> {
  const { credentialId, userId } = jobData;
  const tables = metadata?.tables || [];

  if (tables.length === 0) {
    workerLogger.warn({ userId }, '⚠️ [Oracle] No tables to sync. Run discovery first.');
    return;
  }

  workerLogger.info({
    userId,
    tablesCount: tables.length,
  }, '📦 [Oracle] Starting full sync...');

  const sortedTables = [...tables].sort((a: any, b: any) => a.rows - b.rows);

  let totalRowsProcessed = 0;
  let tablesProcessed = 0;

  for (const table of sortedTables) {
    try {
      workerLogger.info({
        tableName: table.name,
        estimatedRows: table.rows,
        progress: `${tablesProcessed + 1}/${sortedTables.length}`,
      }, `📥 [Oracle] Syncing ${table.name}...`);

      const rowsProcessed = await syncTable(adapter, jobData, table.name, table.timestamp_column);
      
      totalRowsProcessed += rowsProcessed;
      tablesProcessed++;

      const progress = Math.floor((tablesProcessed / sortedTables.length) * 100);
      await job.updateProgress(progress);

    } catch (err: any) {
      workerLogger.error({
        tableName: table.name,
        error: err.message,
      }, `❌ [Oracle] Failed to sync ${table.name}`);
    }
  }

  await supabaseAdmin
    .from('user_credentials')
    .update({
      metadata: {
        ...metadata,
        last_full_sync: new Date().toISOString(),
        last_sync_stats: {
          tables_processed: tablesProcessed,
          rows_processed: totalRowsProcessed,
          duration_ms: Date.now() - new Date(jobData.triggeredAt).getTime(),
        },
      },
    })
    .eq('id', credentialId);

  workerLogger.info({
    userId,
    tablesProcessed,
    totalRowsProcessed,
  }, '✅ [Oracle] Full sync complete');
}

// ============================================================================
// SYNC TABLE HANDLER
// ============================================================================

async function handleSyncTable(
  adapter: OracleAdapter,
  jobData: OracleJobData,
  tableName: string,
  job: Job<OracleJobData>
): Promise<void> {
  const rowsProcessed = await syncTable(adapter, jobData, tableName);
  
  workerLogger.info({
    userId: jobData.userId,
    tableName,
    rowsProcessed,
  }, `✅ [Oracle] Table sync complete`);
}

async function syncTable(
  adapter: OracleAdapter,
  jobData: OracleJobData,
  tableName: string,
  timestampColumn?: string
): Promise<number> {
  const { userId } = jobData;
  
  let totalRows = 0;
  let offset = 0;
  let batchNumber = 0;

  while (true) {
    const result = await adapter.fetchRows({
      tableName,
      limit: BATCH_SIZE,
      offset,
    });

    if (result.rows.length === 0) break;

    batchNumber++;
    totalRows += result.rows.length;
    offset += result.rows.length;

    workerLogger.info({
      tableName,
      batch: batchNumber,
      rowsInBatch: result.rows.length,
      totalRows,
    }, `📦 [Oracle] Batch ${batchNumber}`);

    for (const row of result.rows) {
      const content = adapter.generateRowMarkdown(tableName, row);
      const rowId = adapter.getRowId(row, tableName);

      await getDataIngestionQueue().add('ingest', {
        userId,
        sourceTable: `oracle_${tableName.toLowerCase()}`,
        sourceId: rowId,
        content,
        metadata: {
          ingestion_source: 'oracle_polling',
          table_name: tableName,
          batch_number: batchNumber,
        },
      });
    }

    if (!result.hasMore || result.rows.length < BATCH_SIZE) break;

    await new Promise(resolve => setTimeout(resolve, 100));
  }

  return totalRows;
}

// ============================================================================
// INCREMENTAL SYNC HANDLER
// ============================================================================

async function handleIncrementalSync(
  adapter: OracleAdapter,
  jobData: OracleJobData,
  metadata: any,
  job: Job<OracleJobData>
): Promise<void> {
  const { credentialId, userId } = jobData;
  const tables = metadata?.tables || [];
  const lastSync = metadata?.last_incremental_sync || metadata?.last_full_sync;

  if (!lastSync) {
    workerLogger.warn({ userId }, '⚠️ [Oracle] No previous sync. Running full sync instead.');
    return handleFullSync(adapter, jobData, metadata, job);
  }

  const tablesWithTimestamp = tables.filter((t: any) => t.has_timestamp && t.timestamp_column);

  if (tablesWithTimestamp.length === 0) {
    workerLogger.warn({ userId }, '⚠️ [Oracle] No tables with timestamp for incremental sync.');
    return;
  }

  workerLogger.info({
    userId,
    tablesCount: tablesWithTimestamp.length,
    since: lastSync,
  }, '🔄 [Oracle] Starting incremental sync...');

  let totalChanges = 0;

  for (const table of tablesWithTimestamp) {
    try {
      const result = await adapter.fetchRows({
        tableName: table.name,
        timestampColumn: table.timestamp_column,
        lastTimestamp: lastSync,
        limit: 5000,
      });

      if (result.rows.length > 0) {
        workerLogger.info({
          tableName: table.name,
          changes: result.rows.length,
        }, `🆕 [Oracle] Found ${result.rows.length} changes in ${table.name}`);

        for (const row of result.rows) {
          await getDataIngestionQueue().add('ingest', {
            userId,
            sourceTable: `oracle_${table.name.toLowerCase()}`,
            sourceId: adapter.getRowId(row, table.name),
            content: adapter.generateRowMarkdown(table.name, row),
            metadata: {
              ingestion_source: 'oracle_polling',
              table_name: table.name,
              is_incremental: true,
            },
          });
        }

        totalChanges += result.rows.length;
      }

    } catch (err: any) {
      workerLogger.error({
        tableName: table.name,
        error: err.message,
      }, `❌ [Oracle] Incremental failed for ${table.name}`);
    }
  }

  await supabaseAdmin
    .from('user_credentials')
    .update({
      metadata: {
        ...metadata,
        last_incremental_sync: new Date().toISOString(),
        last_incremental_changes: totalChanges,
      },
    })
    .eq('id', credentialId);

  workerLogger.info({
    userId,
    totalChanges,
  }, '✅ [Oracle] Incremental sync complete');
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function createOraclePollingWorker(): Worker {
  const worker = new Worker(
    QUEUE_NAME,
    processOracleJob,
    {
      connection: createRedisConnection(),
      concurrency: parseInt(process.env.ORACLE_POLLING_CONCURRENCY || '2', 10),
    }
  );

  worker.on('completed', (job) => {
    workerLogger.info({
      jobId: job.id,
      jobType: job.data.jobType,
    }, '✅ [Oracle] Job completed');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({
      jobId: job?.id,
      jobType: job?.data.jobType,
      error: err.message,
    }, '❌ [Oracle] Job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, '[Oracle] Worker error');
  });

  workerLogger.info('🚀 [Oracle] Polling worker started');

  return worker;
}

export default createOraclePollingWorker;