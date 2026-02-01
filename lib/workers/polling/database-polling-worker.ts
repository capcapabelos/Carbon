// lib/workers/polling/database-polling-worker.ts
/**
 * Database Polling Worker - SIMPLIFIED VERSION
 * 
 * Este worker:
 * 1. Lee credenciales de `user_credentials` (NO api_connections)
 * 2. Hace discovery de tablas
 * 3. Sincroniza datos directo a `data_signals` via Data Ingestion Queue
 * 4. NO requiere tablas adicionales (discovered_schemas, sync_configurations)
 * 
 * FILOSOFÍA PALANTIR:
 * - Todo es señal, nada es ruido
 * - Acumular toda la data en data_signals
 * - El modelo encontrará los patrones
 */

import { Worker, Job, Queue } from 'bullmq';
import { createRedisConnection, getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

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

const QUEUE_NAMES = {
  ORACLE_POLLING: 'oracle-polling',
  MYSQL_POLLING: 'mysql-polling',
  POSTGRESQL_POLLING: 'postgresql-polling',
  SUPABASE_POLLING: 'supabase-polling',
  SQLSERVER_POLLING: 'sqlserver-polling',
  DYNAMODB_POLLING: 'dynamodb-polling',
  DATA_INGESTION: 'data-ingestion',
};

const BATCH_SIZE = 1000;
const MAX_TABLES_FOR_AUTO_SYNC = 20; // Solo sync automático si hay menos de 20 tablas

// ============================================================================
// TYPES
// ============================================================================

interface PollingJobData {
  credentialId: string;
  userId: string;
  serviceType: string;
  jobType: 'discovery' | 'full_sync' | 'incremental_sync' | 'sync_table';
  tableName?: string;  // Para sync_table
  triggeredAt: string;
}

interface TableSchema {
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
}

// ============================================================================
// DECRYPTION
// ============================================================================

function decryptCredentials(encryptedData: any): Record<string, any> {
  if (!encryptedData || !encryptedData.data) {
    throw new Error('Invalid encrypted data structure');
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

// ============================================================================
// DATA INGESTION QUEUE
// ============================================================================

let dataIngestionQueue: Queue | null = null;

function getDataIngestionQueue(): Queue {
  if (!dataIngestionQueue) {
    dataIngestionQueue = new Queue(QUEUE_NAMES.DATA_INGESTION, {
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
// DATABASE ADAPTERS
// ============================================================================

interface DatabaseAdapter {
  connect(credentials: Record<string, any>): Promise<void>;
  disconnect(): Promise<void>;
  discoverTables(): Promise<TableSchema[]>;
  fetchRows(tableName: string, lastValue?: any, limit?: number): Promise<{
    rows: Record<string, any>[];
    lastValue: any;
    hasMore: boolean;
  }>;
}

// PostgreSQL/Supabase Adapter
class PostgreSQLAdapter implements DatabaseAdapter {
  private pool: any = null;
  
  async connect(creds: Record<string, any>) {
    const { Pool } = await import('pg');
    this.pool = new Pool({
      host: creds.host,
      port: parseInt(creds.port) || 5432,
      user: creds.user,
      password: creds.password,
      database: creds.database,
      ssl: creds.ssl ? { rejectUnauthorized: false } : undefined,
      max: 5,
    });
    // Test
    const client = await this.pool.connect();
    client.release();
  }
  
  async disconnect() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
  
  async discoverTables(): Promise<TableSchema[]> {
    const result = await this.pool.query(`
      SELECT 
        t.table_schema as schema,
        t.table_name as table_name,
        (SELECT reltuples::bigint FROM pg_class WHERE relname = t.table_name) as estimated_rows
      FROM information_schema.tables t
      WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
        AND t.table_type = 'BASE TABLE'
      ORDER BY estimated_rows DESC NULLS LAST
      LIMIT 50
    `);
    
    const tables: TableSchema[] = [];
    
    for (const row of result.rows) {
      const columnsResult = await this.pool.query(`
        SELECT 
          c.column_name,
          c.data_type,
          c.is_nullable,
          CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END as is_pk
        FROM information_schema.columns c
        LEFT JOIN (
          SELECT kcu.column_name
          FROM information_schema.key_column_usage kcu
          JOIN information_schema.table_constraints tc 
            ON kcu.constraint_name = tc.constraint_name
          WHERE tc.constraint_type = 'PRIMARY KEY'
            AND tc.table_name = $1
            AND tc.table_schema = $2
        ) pk ON pk.column_name = c.column_name
        WHERE c.table_name = $1 AND c.table_schema = $2
      `, [row.table_name, row.schema]);
      
      const columns = columnsResult.rows.map((c: any) => ({
        name: c.column_name,
        type: c.data_type,
        nullable: c.is_nullable === 'YES',
        isPrimaryKey: c.is_pk,
      }));
      
      const timestampCols = columns.filter((c: any) => 
        c.type.includes('timestamp') || c.type.includes('date')
      );
      const suggestedTs = timestampCols.find((c: any) => 
        ['updated_at', 'modified_at', 'changed_at', 'last_modified'].includes(c.name.toLowerCase())
      ) || timestampCols[0];
      
      tables.push({
        tableName: row.table_name,
        schema: row.schema,
        columns,
        estimatedRows: parseInt(row.estimated_rows) || 0,
        hasTimestampColumn: timestampCols.length > 0,
        suggestedTimestampColumn: suggestedTs?.name,
      });
    }
    
    return tables;
  }
  
  async fetchRows(tableName: string, lastValue?: any, limit: number = 1000) {
    // Simple fetch - puede mejorar con cursor/offset
    const result = await this.pool.query(`
      SELECT * FROM ${tableName} 
      LIMIT $1
    `, [limit]);
    
    return {
      rows: result.rows,
      lastValue: result.rows.length > 0 ? result.rows[result.rows.length - 1].id : null,
      hasMore: result.rows.length >= limit,
    };
  }
}

// MySQL Adapter
class MySQLAdapter implements DatabaseAdapter {
  private conn: any = null;
  
  async connect(creds: Record<string, any>) {
    const mysql = await import('mysql2/promise');
    this.conn = await mysql.createConnection({
      host: creds.host,
      port: parseInt(creds.port) || 3306,
      user: creds.user,
      password: creds.password,
      database: creds.database,
    });
  }
  
  async disconnect() {
    if (this.conn) {
      await this.conn.end();
      this.conn = null;
    }
  }
  
  async discoverTables(): Promise<TableSchema[]> {
    const [tables] = await this.conn.execute(`
      SELECT 
        TABLE_NAME as table_name,
        TABLE_SCHEMA as schema_name,
        TABLE_ROWS as estimated_rows
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_ROWS DESC
      LIMIT 50
    `);
    
    const result: TableSchema[] = [];
    
    for (const table of tables as any[]) {
      const [columns] = await this.conn.execute(`
        SELECT 
          COLUMN_NAME as column_name,
          DATA_TYPE as data_type,
          IS_NULLABLE as is_nullable,
          COLUMN_KEY as column_key
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
      `, [table.table_name]);
      
      const cols = (columns as any[]).map(c => ({
        name: c.column_name,
        type: c.data_type,
        nullable: c.is_nullable === 'YES',
        isPrimaryKey: c.column_key === 'PRI',
      }));
      
      const timestampCols = cols.filter(c => 
        ['datetime', 'timestamp', 'date'].includes(c.type)
      );
      
      result.push({
        tableName: table.table_name,
        schema: table.schema_name,
        columns: cols,
        estimatedRows: table.estimated_rows || 0,
        hasTimestampColumn: timestampCols.length > 0,
        suggestedTimestampColumn: timestampCols.find(c => 
          c.name.toLowerCase().includes('update') || c.name.toLowerCase().includes('modif')
        )?.name || timestampCols[0]?.name,
      });
    }
    
    return result;
  }
  
  async fetchRows(tableName: string, lastValue?: any, limit: number = 1000) {
    const [rows] = await this.conn.execute(`SELECT * FROM \`${tableName}\` LIMIT ?`, [limit]);
    return {
      rows: rows as any[],
      lastValue: null,
      hasMore: (rows as any[]).length >= limit,
    };
  }
}

// Oracle Adapter (placeholder - requires oracledb)
class OracleAdapter implements DatabaseAdapter {
  private conn: any = null;
  private oracledb: any = null;
  
  async connect(creds: Record<string, any>) {
    this.oracledb = await import('oracledb');
    this.conn = await this.oracledb.default.getConnection({
      connectionString: creds.connectionString,
      user: creds.user,
      password: creds.password,
    });
  }
  
  async disconnect() {
    if (this.conn) {
      await this.conn.close();
      this.conn = null;
    }
  }
  
  async discoverTables(): Promise<TableSchema[]> {
    const result = await this.conn.execute(`
      SELECT table_name, num_rows 
      FROM user_tables 
      WHERE table_name NOT LIKE 'SYS%'
      ORDER BY num_rows DESC NULLS LAST
      FETCH FIRST 50 ROWS ONLY
    `);
    
    const tables: TableSchema[] = [];
    
    for (const [tableName, numRows] of result.rows || []) {
      const colsResult = await this.conn.execute(`
        SELECT column_name, data_type, nullable
        FROM user_tab_columns
        WHERE table_name = :tableName
      `, { tableName });
      
      const columns = (colsResult.rows || []).map(([name, type, nullable]: any[]) => ({
        name,
        type,
        nullable: nullable === 'Y',
        isPrimaryKey: false,
      }));
      
      const timestampCols = columns.filter((c: any) => 
        c.type.includes('DATE') || c.type.includes('TIMESTAMP')
      );
      
      tables.push({
        tableName,
        schema: 'USER',
        columns,
        estimatedRows: numRows || 0,
        hasTimestampColumn: timestampCols.length > 0,
        suggestedTimestampColumn: timestampCols[0]?.name,
      });
    }
    
    return tables;
  }
  
  async fetchRows(tableName: string, lastValue?: any, limit: number = 1000) {
    const result = await this.conn.execute(
      `SELECT * FROM ${tableName} FETCH FIRST :limit ROWS ONLY`,
      { limit },
      { outFormat: this.oracledb.OUT_FORMAT_OBJECT }
    );
    
    return {
      rows: result.rows || [],
      lastValue: null,
      hasMore: (result.rows || []).length >= limit,
    };
  }
}

// ============================================================================
// ADAPTER FACTORY
// ============================================================================

function createAdapter(serviceType: string): DatabaseAdapter {
  switch (serviceType) {
    case 'postgresql':
    case 'supabase':
      return new PostgreSQLAdapter();
    case 'mysql':
      return new MySQLAdapter();
    case 'oracle':
      return new OracleAdapter();
    default:
      throw new Error(`Adapter not implemented for ${serviceType}`);
  }
}

// ============================================================================
// MARKDOWN GENERATOR
// ============================================================================

function generateRowMarkdown(serviceType: string, tableName: string, row: Record<string, any>): string {
  const lines = [`## ${serviceType.toUpperCase()} - ${tableName}`];
  
  for (const [key, value] of Object.entries(row)) {
    if (value !== null && value !== undefined) {
      let displayValue: string;
      
      if (value instanceof Date) {
        displayValue = value.toISOString();
      } else if (typeof value === 'object') {
        displayValue = JSON.stringify(value).substring(0, 200);
      } else {
        displayValue = String(value).substring(0, 500);
      }
      
      lines.push(`- **${key}:** ${displayValue}`);
    }
  }
  
  return lines.join('\n');
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processPollingJob(job: Job<PollingJobData>): Promise<void> {
  const { credentialId, userId, serviceType, jobType, tableName } = job.data;
  
  workerLogger.info({
    credentialId,
    userId,
    serviceType,
    jobType,
  }, `🔄 [${serviceType}] Starting ${jobType} job`);
  
  // 1. Obtener credenciales de user_credentials
  const { data: credRecord, error: credError } = await supabaseAdmin
    .from('user_credentials')
    .select('encrypted_data, service_type')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();
  
  if (credError || !credRecord) {
    throw new Error(`Credentials not found: ${credError?.message || 'Unknown error'}`);
  }
  
  // 2. Descifrar credenciales
  const credentials = decryptCredentials(credRecord.encrypted_data);
  
  // 3. Crear adapter y conectar
  const adapter = createAdapter(serviceType);
  
  try {
    await adapter.connect(credentials);
    workerLogger.info({ serviceType }, `✅ [${serviceType}] Connected`);
    
    switch (jobType) {
      case 'discovery':
        await handleDiscovery(adapter, job.data);
        break;
        
      case 'full_sync':
        await handleFullSync(adapter, job.data, job);
        break;
        
      case 'sync_table':
        if (!tableName) throw new Error('tableName required for sync_table');
        await handleTableSync(adapter, job.data, tableName, job);
        break;
        
      default:
        workerLogger.warn({ jobType }, `Unknown job type: ${jobType}`);
    }
    
  } finally {
    await adapter.disconnect();
  }
}

// ============================================================================
// DISCOVERY HANDLER
// ============================================================================

async function handleDiscovery(
  adapter: DatabaseAdapter,
  jobData: PollingJobData
): Promise<void> {
  const { credentialId, userId, serviceType } = jobData;
  
  workerLogger.info({ userId, serviceType }, `🔍 [${serviceType}] Discovering tables...`);
  
  // Descubrir tablas
  const tables = await adapter.discoverTables();
  
  workerLogger.info({
    userId,
    serviceType,
    tablesFound: tables.length,
  }, `📊 [${serviceType}] Found ${tables.length} tables`);
  
  // Guardar discovery en user_credentials.metadata
  await supabaseAdmin
    .from('user_credentials')
    .update({
      metadata: {
        discovered_at: new Date().toISOString(),
        tables_count: tables.length,
        tables: tables.map(t => ({
          name: t.tableName,
          schema: t.schema,
          rows: t.estimatedRows,
          has_timestamp: t.hasTimestampColumn,
        })),
      },
    })
    .eq('id', credentialId);
  
  // Enviar resumen de discovery a Data Ingestion
  const summaryContent = `## ${serviceType.toUpperCase()} Database Discovery

**User:** ${userId}
**Discovered At:** ${new Date().toISOString()}
**Total Tables:** ${tables.length}

### Tables Found:
${tables.slice(0, 10).map(t => `- **${t.tableName}** (${t.schema}): ~${t.estimatedRows.toLocaleString()} rows${t.hasTimestampColumn ? ' ✓ timestamp' : ''}`).join('\n')}
${tables.length > 10 ? `\n... and ${tables.length - 10} more tables` : ''}
`;

  await getDataIngestionQueue().add('ingest', {
    userId,
    sourceTable: `${serviceType}_discovery`,
    sourceId: credentialId,
    content: summaryContent,
    metadata: {
      ingestion_source: `${serviceType}_polling`,
      job_type: 'discovery',
      tables_count: tables.length,
    },
  });
  
  // Si hay pocas tablas, encolar full_sync automáticamente
  if (tables.length <= MAX_TABLES_FOR_AUTO_SYNC && tables.length > 0) {
    workerLogger.info({
      userId,
      serviceType,
      tablesCount: tables.length,
    }, `📤 [${serviceType}] Auto-enqueueing full sync (≤${MAX_TABLES_FOR_AUTO_SYNC} tables)`);
    
    // Encolar full sync
    const queue = new Queue(getQueueNameForService(serviceType), {
      connection: getRedisConnection(),
    });
    
    await queue.add(
      `${serviceType}-full-sync-${credentialId}`,
      {
        ...jobData,
        jobType: 'full_sync',
      },
      {
        delay: 5000, // Esperar 5s antes de empezar el sync
      }
    );
  } else {
    workerLogger.info({
      userId,
      serviceType,
      tablesCount: tables.length,
    }, `⏸️ [${serviceType}] Too many tables for auto-sync. User should select tables.`);
  }
  
  workerLogger.info({ userId, serviceType }, `✅ [${serviceType}] Discovery complete`);
}

// ============================================================================
// FULL SYNC HANDLER
// ============================================================================

async function handleFullSync(
  adapter: DatabaseAdapter,
  jobData: PollingJobData,
  job: Job<PollingJobData>
): Promise<void> {
  const { credentialId, userId, serviceType } = jobData;
  
  // Obtener tablas descubiertas
  const { data: cred } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata')
    .eq('id', credentialId)
    .single();
  
  const tables = (cred?.metadata?.tables || []) as Array<{ name: string; rows: number }>;
  
  if (tables.length === 0) {
    workerLogger.warn({ userId, serviceType }, `⚠️ No tables to sync. Run discovery first.`);
    return;
  }
  
  // Ordenar por número de rows (menores primero para feedback rápido)
  const sortedTables = [...tables].sort((a, b) => a.rows - b.rows);
  
  let totalRows = 0;
  let tablesProcessed = 0;
  
  for (const table of sortedTables) {
    workerLogger.info({
      userId,
      serviceType,
      tableName: table.name,
      estimatedRows: table.rows,
      progress: `${tablesProcessed + 1}/${sortedTables.length}`,
    }, `📥 [${serviceType}] Syncing table ${table.name}...`);
    
    try {
      const rowsProcessed = await syncTable(adapter, jobData, table.name);
      totalRows += rowsProcessed;
      tablesProcessed++;
      
      // Update progress
      await job.updateProgress(Math.floor((tablesProcessed / sortedTables.length) * 100));
      
    } catch (err: any) {
      workerLogger.error({
        userId,
        serviceType,
        tableName: table.name,
        error: err.message,
      }, `❌ [${serviceType}] Failed to sync table ${table.name}`);
      // Continuar con la siguiente tabla
    }
  }
  
  workerLogger.info({
    userId,
    serviceType,
    tablesProcessed,
    totalRows,
  }, `✅ [${serviceType}] Full sync complete`);
}

// ============================================================================
// TABLE SYNC HANDLER
// ============================================================================

async function handleTableSync(
  adapter: DatabaseAdapter,
  jobData: PollingJobData,
  tableName: string,
  job: Job<PollingJobData>
): Promise<void> {
  const rowsProcessed = await syncTable(adapter, jobData, tableName);
  
  workerLogger.info({
    userId: jobData.userId,
    serviceType: jobData.serviceType,
    tableName,
    rowsProcessed,
  }, `✅ [${jobData.serviceType}] Table sync complete`);
}

async function syncTable(
  adapter: DatabaseAdapter,
  jobData: PollingJobData,
  tableName: string
): Promise<number> {
  const { userId, serviceType } = jobData;
  
  let totalRows = 0;
  let lastValue: any = null;
  let batchNumber = 0;
  
  while (true) {
    const result = await adapter.fetchRows(tableName, lastValue, BATCH_SIZE);
    
    if (result.rows.length === 0) break;
    
    batchNumber++;
    totalRows += result.rows.length;
    lastValue = result.lastValue;
    
    workerLogger.info({
      tableName,
      batch: batchNumber,
      rowsInBatch: result.rows.length,
      totalRows,
    }, `📦 [${serviceType}] Batch ${batchNumber}: ${result.rows.length} rows`);
    
    // Enviar cada row a Data Ingestion
    for (const row of result.rows) {
      const content = generateRowMarkdown(serviceType, tableName, row);
      const rowId = getRowId(row, tableName);
      
      await getDataIngestionQueue().add('ingest', {
        userId,
        sourceTable: `${serviceType}_${tableName}`.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
        sourceId: rowId,
        content,
        metadata: {
          ingestion_source: `${serviceType}_polling`,
          table_name: tableName,
          batch_number: batchNumber,
        },
      });
    }
    
    // Si no hay más o el batch no está lleno, terminar
    if (!result.hasMore || result.rows.length < BATCH_SIZE) break;
    
    // Pequeña pausa entre batches para no saturar
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  
  return totalRows;
}

function getRowId(row: Record<string, any>, tableName: string): string {
  // Intentar encontrar un ID
  const idKeys = ['id', 'ID', '_id', `${tableName}_id`, 'uuid', 'pk'];
  
  for (const key of idKeys) {
    if (row[key] !== undefined) {
      return String(row[key]);
    }
  }
  
  // Fallback: hash de las primeras columnas
  const keys = Object.keys(row).slice(0, 3);
  return keys.map(k => row[k]).join('-');
}

// ============================================================================
// QUEUE NAME HELPER
// ============================================================================

function getQueueNameForService(serviceType: string): string {
  const map: Record<string, string> = {
    oracle: QUEUE_NAMES.ORACLE_POLLING,
    mysql: QUEUE_NAMES.MYSQL_POLLING,
    postgresql: QUEUE_NAMES.POSTGRESQL_POLLING,
    supabase: QUEUE_NAMES.SUPABASE_POLLING,
    sqlserver: QUEUE_NAMES.SQLSERVER_POLLING,
    dynamodb: QUEUE_NAMES.DYNAMODB_POLLING,
  };
  return map[serviceType] || `${serviceType}-polling`;
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function createPollingWorker(serviceType: string): Worker {
  const queueName = getQueueNameForService(serviceType);
  
  const worker = new Worker(
    queueName,
    processPollingJob,
    {
      connection: createRedisConnection(),
      concurrency: parseInt(process.env.POLLING_CONCURRENCY || '2', 10),
    }
  );
  
  worker.on('completed', (job) => {
    workerLogger.info({
      jobId: job.id,
      serviceType,
      jobType: job.data.jobType,
    }, `✅ [${serviceType}] Job completed`);
  });
  
  worker.on('failed', (job, err) => {
    workerLogger.error({
      jobId: job?.id,
      serviceType,
      error: err.message,
    }, `❌ [${serviceType}] Job failed`);
  });
  
  worker.on('error', (err) => {
    workerLogger.error({ err, serviceType }, `[${serviceType}] Worker error`);
  });
  
  workerLogger.info({ serviceType, queueName }, `🚀 [${serviceType}] Polling worker started`);
  
  return worker;
}

// ============================================================================
// START ALL POLLING WORKERS
// ============================================================================

export function startAllPollingWorkers(): Worker[] {
  const services = ['oracle', 'mysql', 'postgresql', 'supabase'];
  
  workerLogger.info({ services }, '🚀 Starting all polling workers...');
  
  return services.map(service => createPollingWorker(service));
}

export default {
  createPollingWorker,
  startAllPollingWorkers,
};