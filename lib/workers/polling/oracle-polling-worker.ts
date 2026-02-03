// lib/workers/polling/oracle-polling-worker.ts
/**
 * Oracle Polling Worker - Smart Ingestion v2.1
 * 
 * ESTRATEGIA DE INGESTA INTELIGENTE:
 * 1. SCHEMA SUMMARY → Estructura completa de la DB (solo metadata)
 * 2. TABLE PROFILES → Estadísticas, distribuciones, top values
 * 3. RECENT DATA    → Últimas N filas (default 100)
 * 4. AGGREGATIONS   → Resúmenes numéricos
 * 
 * DEDUPLICACIÓN:
 * - sourceId basado en userId + tableName (NO credentialId)
 * - Si el usuario reconecta, se ACTUALIZAN los mismos documentos
 * - Al desconectar, se LIMPIAN los data_signals de Oracle
 * 
 * SELECCIÓN DE TABLAS:
 * - Discovery solo guarda metadata en credential, NO sincroniza datos
 * - Usuario debe seleccionar tablas via PUT /api/integrations/oracle/tables
 * - full_sync y incremental_sync SOLO procesan tablas en selected_tables
 * 
 * ACTUALIZACIONES PERIÓDICAS:
 * - Después del full_sync inicial, se encola incremental_sync recurrente
 * - Frecuencia configurable (default: cada 6 horas)
 * - Incremental regenera profiles de tablas con cambios
 * 
 * LÍMITES:
 * - Max 50 tablas por discovery
 * - Max 100 rows recientes por tabla
 * - Max 10,000 rows totales por sync
 * - Ventana de antigüedad: últimos 90 días
 */

import { Worker, Job, Queue } from 'bullmq';
import { createRedisConnection, getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// ============================================================================
// TYPES
// ============================================================================

export interface OracleCredentials {
  connectionString?: string;
  host?: string;
  port?: number;
  serviceName?: string;
  sid?: string;
  user: string;
  password: string;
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

interface OracleJobData {
  credentialId: string;
  userId: string;
  serviceType: 'oracle';
  jobType: 'discovery' | 'full_sync' | 'incremental_sync' | 'sync_table' | 'cleanup';
  tableName?: string;
  triggeredAt: string;
}

// ============================================================================
// INGESTION LIMITS
// ============================================================================

const LIMITS = {
  MAX_TABLES: 50,
  MAX_RECENT_ROWS_PER_TABLE: 100,
  MAX_TOTAL_ROWS: 10_000,
  DATA_FRESHNESS_DAYS: 90,
  MAX_TABLES_AUTO_SYNC: 20,
  SAMPLE_ROWS: 5,
  /** Hours between incremental syncs */
  INCREMENTAL_INTERVAL_HOURS: 6,
};

// ============================================================================
// STABLE SOURCE IDS
// ============================================================================

/**
 * Genera sourceIds estables basados en userId + tableName.
 * Esto asegura que si el usuario desconecta y reconecta Oracle,
 * los documentos se ACTUALIZAN en vez de duplicarse.
 */
function stableSourceId(userId: string, docType: 'schema' | 'profile', tableName?: string): string {
  if (docType === 'schema') return `oracle:${userId}:schema`;
  return `oracle:${userId}:profile:${tableName}`;
}

function stableSourceTable(docType: 'schema' | 'profile', tableName?: string): string {
  if (docType === 'schema') return 'oracle_schema';
  return `oracle_profile_${tableName!.toLowerCase()}`;
}

// ============================================================================
// SAFE SERIALIZATION
// ============================================================================

function safeStringify(obj: any, maxDepth: number = 5): string {
  const seen = new WeakSet();

  function serialize(value: any, depth: number): any {
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return value.length > 2000 ? value.substring(0, 2000) + '...[truncated]' : value;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'symbol') return value.toString();
    if (typeof value === 'function') return '[Function]';
    if (value instanceof Date) return value.toISOString();
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
      return value.length <= 100 ? `[Binary: ${Buffer.from(value).toString('hex')}]` : `[Binary: ${value.length} bytes]`;
    }
    if (depth >= maxDepth) return '[Object: max depth]';
    if (typeof value === 'object') {
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
    }
    if (Array.isArray(value)) {
      if (value.length > 50) return [...value.slice(0, 50).map(v => serialize(v, depth + 1)), `...[${value.length - 50} more]`];
      return value.map(v => serialize(v, depth + 1));
    }
    if (value && typeof value === 'object' && (typeof value.getData === 'function' || typeof value.read === 'function')) return '[LOB Object]';
    if (value?.constructor && !['Object', 'Array'].includes(value.constructor.name)) return `[${value.constructor.name}]`;
    const result: Record<string, any> = {};
    try {
      const keys = Object.keys(value);
      for (const key of keys.slice(0, 100)) {
        try { result[key] = serialize(value[key], depth + 1); } catch { result[key] = '[Unserializable]'; }
      }
    } catch { return '[Unserializable Object]'; }
    return result;
  }

  try { return JSON.stringify(serialize(obj, 0)); }
  catch { return JSON.stringify({ error: 'Failed to serialize' }); }
}

function safeRow(row: Record<string, any>): Record<string, any> {
  const safe: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    try {
      if (value === null || value === undefined) safe[key] = null;
      else if (value instanceof Date) safe[key] = value.toISOString();
      else if (Buffer.isBuffer(value) || value instanceof Uint8Array) safe[key] = `[Binary: ${value.length} bytes]`;
      else if (typeof value === 'bigint') safe[key] = value.toString();
      else if (typeof value === 'object') {
        if (typeof value.getData === 'function') safe[key] = '[LOB]';
        else { try { const str = safeStringify(value, 3); safe[key] = str.length > 500 ? str.substring(0, 500) + '...' : str; } catch { safe[key] = '[Complex Object]'; } }
      } else {
        const str = String(value);
        safe[key] = str.length > 2000 ? str.substring(0, 2000) + '...' : str;
      }
    } catch { safe[key] = '[Error reading value]'; }
  }
  return safe;
}

// ============================================================================
// SYSTEM TABLE EXCLUSION
// ============================================================================

const SYSTEM_TABLE_PREFIXES = [
  'SYS_', 'MLOG$', 'RUPD$', 'BIN$', 'DBTOOLS$', 'AQ$', 'LOGMNR',
  'ROLLING$', 'SCHEDULER$', 'REDO_', 'DR$', 'LOGSTDBY$', 'OL$', 'HELP',
];

function isSystemTable(tableName: string): boolean {
  return SYSTEM_TABLE_PREFIXES.some(prefix => tableName.toUpperCase().startsWith(prefix));
}

// ============================================================================
// ORACLE ADAPTER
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
    if (creds.sid) return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${creds.sid})))`;
    return `${host}:${port}/ORCL`;
  }

  async connect(credentials: OracleCredentials): Promise<void> {
    this.oracledb = await import('oracledb');
    try { this.oracledb.default.initOracleClient?.(); } catch { /* thin mode */ }
    this.oracledb.default.outFormat = this.oracledb.default.OUT_FORMAT_OBJECT;
    this.oracledb.default.autoCommit = true;
    this.oracledb.default.fetchAsString = [this.oracledb.default.CLOB];
    this.oracledb.default.fetchAsBuffer = [this.oracledb.default.BLOB];

    const connStr = this.buildConnectionString(credentials);
    workerLogger.info({ connectionString: connStr.substring(0, 60) + '...', user: credentials.user }, '[Oracle] Connecting...');

    this.connection = await this.oracledb.default.getConnection({
      user: credentials.user, password: credentials.password, connectionString: connStr,
    });
    workerLogger.info('[Oracle] Connected successfully');
  }

  async disconnect(): Promise<void> {
    if (this.connection) { try { await this.connection.close(); } catch {} this.connection = null; }
  }

  async getDatabaseInfo(): Promise<{ version: string; serviceName: string; instanceName: string }> {
    const result = await this.connection.execute(`SELECT banner AS version FROM v$version WHERE ROWNUM = 1`);
    const inst = await this.connection.execute(
      `SELECT SYS_CONTEXT('USERENV','SERVICE_NAME') AS service_name, SYS_CONTEXT('USERENV','INSTANCE_NAME') AS instance_name FROM DUAL`
    );
    return {
      version: result.rows?.[0]?.VERSION || 'Unknown',
      serviceName: inst.rows?.[0]?.SERVICE_NAME || 'Unknown',
      instanceName: inst.rows?.[0]?.INSTANCE_NAME || 'Unknown',
    };
  }

  async discoverTables(schema?: string): Promise<TableInfo[]> {
    const owner = schema?.toUpperCase() || this.connection?.user?.toUpperCase() || 'SYSTEM';
    const tablesResult = await this.connection.execute(
      `SELECT t.TABLE_NAME, t.OWNER, NVL(t.NUM_ROWS, 0) AS ESTIMATED_ROWS
       FROM ALL_TABLES t
       WHERE t.OWNER = :schema
         AND t.TABLE_NAME NOT LIKE 'SYS_%' AND t.TABLE_NAME NOT LIKE 'MLOG$%'
         AND t.TABLE_NAME NOT LIKE 'RUPD$%' AND t.TABLE_NAME NOT LIKE 'BIN$%'
         AND t.TABLE_NAME NOT LIKE 'DBTOOLS$%' AND t.TABLE_NAME NOT LIKE 'AQ$%'
         AND t.TABLE_NAME NOT LIKE 'LOGMNR%' AND t.TABLE_NAME NOT LIKE 'ROLLING$%'
         AND t.TABLE_NAME NOT LIKE 'SCHEDULER$%' AND t.TABLE_NAME NOT LIKE 'REDO_%'
         AND t.TABLE_NAME NOT LIKE 'DR$%' AND t.TABLE_NAME NOT LIKE 'OL$%'
       ORDER BY t.NUM_ROWS DESC NULLS LAST
       FETCH FIRST :maxTables ROWS ONLY`,
      { schema: owner, maxTables: LIMITS.MAX_TABLES }
    );

    const tables: TableInfo[] = [];
    for (const row of tablesResult.rows || []) {
      const tableName = row.TABLE_NAME;
      const tableOwner = row.OWNER;
      if (isSystemTable(tableName)) continue;

      try {
        const columnsResult = await this.connection.execute(
          `SELECT c.COLUMN_NAME, c.DATA_TYPE, c.NULLABLE,
                  CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
           FROM ALL_TAB_COLUMNS c
           LEFT JOIN (
             SELECT cc.COLUMN_NAME FROM ALL_CONS_COLUMNS cc
             JOIN ALL_CONSTRAINTS con ON cc.CONSTRAINT_NAME = con.CONSTRAINT_NAME AND cc.OWNER = con.OWNER
             WHERE con.CONSTRAINT_TYPE = 'P' AND con.OWNER = :owner AND con.TABLE_NAME = :tableName
           ) pk ON c.COLUMN_NAME = pk.COLUMN_NAME
           WHERE c.OWNER = :owner AND c.TABLE_NAME = :tableName ORDER BY c.COLUMN_ID`,
          { owner: tableOwner, tableName }
        );

        const columns = (columnsResult.rows || []).map((col: any) => ({
          name: col.COLUMN_NAME, type: col.DATA_TYPE,
          nullable: col.NULLABLE === 'Y', isPrimaryKey: col.IS_PK === 1,
        }));

        const timestampCols = columns.filter((c: any) =>
          (c.type.includes('DATE') || c.type.includes('TIMESTAMP')) &&
          TIMESTAMP_PATTERNS.some((p: string) => c.name.toLowerCase().includes(p))
        );
        const sequenceCols = columns.filter((c: any) => c.isPrimaryKey && (c.type.includes('NUMBER') || c.type.includes('INTEGER')));

        tables.push({
          tableName, schema: tableOwner, columns,
          estimatedRows: row.ESTIMATED_ROWS || 0,
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: timestampCols[0]?.name,
          hasSequenceColumn: sequenceCols.length > 0,
          suggestedSequenceColumn: sequenceCols[0]?.name,
        });
      } catch (err: any) {
        workerLogger.warn({ tableName, error: err.message }, `⚠️ [Oracle] Skipping table ${tableName}`);
      }
    }
    return tables;
  }

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    try { const r = await this.connection.execute(`SELECT COUNT(*) AS cnt FROM ${qt}`); return r.rows?.[0]?.CNT || 0; }
    catch { return 0; }
  }

  async fetchRecentRows(config: {
    tableName: string; schema?: string; limit: number;
    timestampColumn?: string; freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    const qt = config.schema ? `"${config.schema}"."${config.tableName}"` : `"${config.tableName}"`;
    let sql: string;
    let binds: Record<string, any> = { limit: config.limit };

    if (config.timestampColumn) {
      if (config.freshnessDate) {
        sql = `SELECT * FROM ${qt} WHERE "${config.timestampColumn}" >= TO_DATE(:freshDate, 'YYYY-MM-DD') ORDER BY "${config.timestampColumn}" DESC FETCH FIRST :limit ROWS ONLY`;
        binds.freshDate = config.freshnessDate;
      } else {
        sql = `SELECT * FROM ${qt} ORDER BY "${config.timestampColumn}" DESC FETCH FIRST :limit ROWS ONLY`;
      }
    } else {
      sql = `SELECT * FROM ${qt} ORDER BY ROWID DESC FETCH FIRST :limit ROWS ONLY`;
    }

    const result = await this.connection.execute(sql, binds);
    return (result.rows || []).map((row: any) => safeRow(row));
  }

  async getTableAggregations(tableName: string, columns: TableInfo['columns'], schema?: string): Promise<string> {
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    const lines: string[] = [];

    const countResult = await this.connection.execute(`SELECT COUNT(*) AS cnt FROM ${qt}`);
    lines.push(`**Total Rows:** ${(countResult.rows?.[0]?.CNT || 0).toLocaleString()}`);

    const numericCols = columns.filter(c =>
      (c.type.includes('NUMBER') || c.type.includes('FLOAT') || c.type.includes('INTEGER') || c.type.includes('DECIMAL')) && !c.isPrimaryKey
    );
    for (const col of numericCols.slice(0, 10)) {
      try {
        const r = await this.connection.execute(
          `SELECT MIN("${col.name}") AS min_val, MAX("${col.name}") AS max_val, ROUND(AVG("${col.name}"), 2) AS avg_val, SUM("${col.name}") AS sum_val, COUNT(DISTINCT "${col.name}") AS distinct_count FROM ${qt}`
        );
        const s = r.rows?.[0];
        if (s) lines.push(`**${col.name}:** min=${s.MIN_VAL}, max=${s.MAX_VAL}, avg=${s.AVG_VAL}, sum=${s.SUM_VAL}, distinct=${s.DISTINCT_COUNT}`);
      } catch {}
    }

    const dateCols = columns.filter(c => c.type.includes('DATE') || c.type.includes('TIMESTAMP'));
    for (const col of dateCols.slice(0, 5)) {
      try {
        const r = await this.connection.execute(`SELECT MIN("${col.name}") AS min_date, MAX("${col.name}") AS max_date FROM ${qt}`);
        const d = r.rows?.[0];
        if (d?.MIN_DATE) {
          const minD = d.MIN_DATE instanceof Date ? d.MIN_DATE.toISOString().split('T')[0] : String(d.MIN_DATE);
          const maxD = d.MAX_DATE instanceof Date ? d.MAX_DATE.toISOString().split('T')[0] : String(d.MAX_DATE);
          lines.push(`**${col.name}:** from ${minD} to ${maxD}`);
        }
      } catch {}
    }

    const stringCols = columns.filter(c => (c.type.includes('VARCHAR') || c.type.includes('CHAR')) && !c.isPrimaryKey);
    for (const col of stringCols.slice(0, 5)) {
      try {
        const r = await this.connection.execute(
          `SELECT "${col.name}" AS val, COUNT(*) AS cnt FROM ${qt} WHERE "${col.name}" IS NOT NULL GROUP BY "${col.name}" ORDER BY COUNT(*) DESC FETCH FIRST 5 ROWS ONLY`
        );
        const topValues = (r.rows || []).map((row: any) => `${row.VAL} (${row.CNT})`).join(', ');
        if (topValues) lines.push(`**${col.name} (top values):** ${topValues}`);
      } catch {}
    }

    return lines.join('\n');
  }

  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    const result = await this.connection.execute(`SELECT * FROM ${qt} FETCH FIRST :limit ROWS ONLY`, { limit });
    return (result.rows || []).map((row: any) => safeRow(row));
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

// ============================================================================
// HELPERS
// ============================================================================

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
  workerLogger.info({ credentialId, status, error: errorMessage }, '[Oracle] Credential status updated');
}

function getFriendlyError(message: string): string {
  if (message.includes('ORA-01017')) return 'Usuario o contraseña incorrectos.';
  if (message.includes('ORA-12506') || message.includes('NJS-511')) return 'No se pudo conectar al servidor Oracle.';
  if (message.includes('ORA-12541')) return 'Servidor Oracle no encontrado.';
  if (message.includes('ORA-12514')) return 'Service name no encontrado.';
  if (message.includes('NJS-500') || message.includes('timeout')) return 'Tiempo de conexión agotado.';
  if (message.includes('decrypt') || message.includes('cipher')) return 'Error al descifrar credenciales. Reconecta Oracle.';
  return message.length > 200 ? message.substring(0, 200) + '...' : message;
}

function decryptCredentials(encryptedData: any): OracleCredentials {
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
// CLEANUP — Borra data_signals de Oracle cuando el usuario desconecta
// ============================================================================

async function handleCleanup(jobData: OracleJobData): Promise<void> {
  const { userId } = jobData;

  workerLogger.info({ userId }, '🧹 [Oracle] Cleaning up data_signals...');

  // Borrar todos los data_signals cuyo source_id empiece con oracle:{userId}
  const { data: signals, error } = await supabaseAdmin
    .from('data_signals')
    .select('id, source_id')
    .eq('user_id', userId)
    .like('source_id', `oracle:${userId}:%`);

  if (error) {
    workerLogger.error({ error: error.message }, '❌ [Oracle] Cleanup query failed');
    return;
  }

  if (signals && signals.length > 0) {
    const ids = signals.map((s: any) => s.id);

    // Borrar en batches de 100
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      await supabaseAdmin
        .from('data_signals')
        .delete()
        .in('id', batch);
    }

    workerLogger.info({ userId, deleted: signals.length }, '✅ [Oracle] Cleaned up data_signals');
  } else {
    workerLogger.info({ userId }, '✅ [Oracle] No data_signals to clean up');
  }
}

// ============================================================================
// SCHEDULE NEXT INCREMENTAL SYNC
// ============================================================================

async function scheduleNextIncrementalSync(jobData: OracleJobData): Promise<void> {
  const { credentialId, userId } = jobData;
  const delayMs = LIMITS.INCREMENTAL_INTERVAL_HOURS * 60 * 60 * 1000;

  const queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });

  // Usar jobId fijo para evitar duplicados en la cola
  const jobId = `oracle-incremental-${credentialId}`;

  try {
    await queue.add(
      jobId,
      {
        ...jobData,
        jobType: 'incremental_sync',
        triggeredAt: new Date(Date.now() + delayMs).toISOString(),
      },
      {
        delay: delayMs,
        jobId, // BullMQ ignora jobs con el mismo jobId si ya están en cola
        priority: 3,
        removeOnComplete: true,
      }
    );

    workerLogger.info({
      userId, credentialId,
      nextSync: new Date(Date.now() + delayMs).toISOString(),
      intervalHours: LIMITS.INCREMENTAL_INTERVAL_HOURS,
    }, `⏰ [Oracle] Next incremental sync scheduled`);
  } catch (err: any) {
    // Si el job ya existe, está bien
    if (!err.message?.includes('already exists')) {
      workerLogger.warn({ error: err.message }, '⚠️ [Oracle] Failed to schedule incremental sync');
    }
  }
}

// ============================================================================
// DOCUMENT GENERATORS
// ============================================================================

function generateSchemaDocument(userId: string, dbInfo: any, tables: TableInfo[]): string {
  const lines = [
    `# Oracle Database Schema`,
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

  // Detect relationships
  const fkHints: string[] = [];
  for (const table of tables) {
    for (const col of table.columns) {
      const colLower = col.name.toLowerCase();
      if (colLower.endsWith('_id') && !col.isPrimaryKey) {
        const refTable = colLower.replace('_id', '').toUpperCase();
        const match = tables.find(t => t.tableName === refTable || t.tableName === refTable + 'S');
        if (match) fkHints.push(`- ${table.tableName}.${col.name} → ${match.tableName}`);
      }
    }
  }
  if (fkHints.length > 0) { lines.push(``, `## Detected Relationships`); fkHints.forEach(h => lines.push(h)); }

  return lines.join('\n');
}

function generateTableProfile(
  tableName: string, schema: string, columns: TableInfo['columns'],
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
// JOB PROCESSOR
// ============================================================================

async function processOracleJob(job: Job<OracleJobData>): Promise<void> {
  const { credentialId, userId, jobType, tableName } = job.data;

  workerLogger.info({ jobId: job.id, credentialId, userId, jobType, tableName }, `🔄 [Oracle] Starting ${jobType} job`);

  // Cleanup doesn't need Oracle connection
  if (jobType === 'cleanup') {
    await handleCleanup(job.data);
    return;
  }

  // Verify credential still exists (user might have disconnected)
  const { data: credRecord, error: credError } = await supabaseAdmin
    .from('user_credentials')
    .select('encrypted_data, metadata')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (credError || !credRecord) {
    workerLogger.info({ credentialId }, '[Oracle] Credential no longer exists, skipping job');
    return; // Don't throw — credential was deleted, this is expected
  }

  const credentials = decryptCredentials(credRecord.encrypted_data);
  const adapter = new OracleAdapter();

  try {
    await adapter.connect(credentials);
    await updateCredentialStatus(credentialId, 'verified');

    switch (jobType) {
      case 'discovery':
        await handleDiscovery(adapter, job.data, credRecord.metadata);
        break;
      case 'full_sync':
        await handleSmartSync(adapter, job.data, credRecord.metadata, job);
        break;
      case 'sync_table':
        if (!tableName) throw new Error('tableName required');
        await handleSingleTableProfile(adapter, job.data, tableName);
        break;
      case 'incremental_sync':
        await handleIncrementalSync(adapter, job.data, credRecord.metadata, job);
        break;
    }
  } catch (err: any) {
    await updateCredentialStatus(credentialId, 'error', {}, getFriendlyError(err.message));
    throw err;
  } finally {
    await adapter.disconnect();
  }
}

// ============================================================================
// DISCOVERY — Solo guarda metadata, NO sincroniza datos automáticamente
// ============================================================================

async function handleDiscovery(adapter: OracleAdapter, jobData: OracleJobData, currentMetadata: any): Promise<void> {
  const { credentialId, userId } = jobData;
  workerLogger.info({ userId }, '🔍 [Oracle] Starting discovery...');

  let dbInfo;
  try { dbInfo = await adapter.getDatabaseInfo(); }
  catch { dbInfo = { version: 'Unknown', serviceName: 'Unknown', instanceName: 'Unknown' }; }

  const tables = await adapter.discoverTables();

  workerLogger.info({ userId, tablesFound: tables.length }, '✅ [Oracle] Discovery complete');

  // Guardar metadata de tablas descubiertas
  await updateCredentialStatus(credentialId, 'verified', {
    discovered_at: new Date().toISOString(), 
    database_info: dbInfo,
    tables_count: tables.length,
    total_estimated_rows: tables.reduce((sum: number, t: TableInfo) => sum + t.estimatedRows, 0),
    tables: tables.map((t: TableInfo) => ({
      name: t.tableName, 
      schema: t.schema, 
      rows: t.estimatedRows,
      has_timestamp: t.hasTimestampColumn, 
      timestamp_column: t.suggestedTimestampColumn,
      columns_count: t.columns.length,
    })),
  });

  // ⛔ NO auto-enqueue full_sync
  // Usuario debe seleccionar tablas primero via PUT /api/integrations/oracle/tables
  // Ese endpoint disparará el full_sync con selected_tables en metadata
  workerLogger.info({ userId, tablesFound: tables.length },
    `📋 [Oracle] Discovery complete. Waiting for user to select tables.`);
}

// ============================================================================
// SMART SYNC — Solo sincroniza tablas seleccionadas por el usuario
// ============================================================================

async function handleSmartSync(adapter: OracleAdapter, jobData: OracleJobData, metadata: any, job: Job<OracleJobData>): Promise<void> {
  const { credentialId, userId } = jobData;
  const allTables = metadata?.tables || [];
  const selectedTables: string[] = metadata?.selected_tables || [];
  const syncConfig: Record<string, any> = metadata?.sync_config || {};

  // ── FILTER: Solo sincronizar tablas seleccionadas por el usuario ──
  if (selectedTables.length === 0) {
    workerLogger.info({ userId },
      `⏸️ [Oracle] No tables selected by user. Skipping sync.`);
    return;
  }

  const tablesToSync = allTables.filter((t: any) => selectedTables.includes(t.name));
  if (tablesToSync.length === 0) {
    workerLogger.info({ userId },
      `⏸️ [Oracle] Selected tables not found in discovery. Skipping sync.`);
    return;
  }

  workerLogger.info({ userId, tablesCount: tablesToSync.length, selected: selectedTables },
    `📦 [Oracle] Smart sync — ${tablesToSync.length} selected tables...`);

  const freshnessDate = new Date();
  freshnessDate.setDate(freshnessDate.getDate() - LIMITS.DATA_FRESHNESS_DAYS);
  const freshnessDateStr = freshnessDate.toISOString().split('T')[0];

  let tablesProcessed = 0, tablesFailed = 0, totalDocuments = 0, totalRowsIngested = 0;
  let globalRowBudget = LIMITS.MAX_TOTAL_ROWS;

  const fullTables = await adapter.discoverTables();
  const tableMap = new Map(fullTables.map(t => [t.tableName, t]));

  // Detectar tablas que ya no existen → limpiar sus data_signals
  const currentTableNames = new Set(fullTables.map(t => t.tableName));
  const previousSelectedTables = selectedTables.filter((name: string) => !currentTableNames.has(name));

  if (previousSelectedTables.length > 0) {
    workerLogger.info({ removedTables: previousSelectedTables }, '🗑️ [Oracle] Cleaning up removed tables...');
    for (const removed of previousSelectedTables) {
      await supabaseAdmin
        .from('data_signals')
        .delete()
        .eq('user_id', userId)
        .eq('source_id', stableSourceId(userId, 'profile', removed));
    }
  }

  for (const tableMeta of tablesToSync) {
    if (globalRowBudget <= 0) break;
    const tableInfo = tableMap.get(tableMeta.name);
    if (!tableInfo) continue;

    // Límite de filas por tabla desde la configuración del usuario
    const tableRowLimit = syncConfig[tableMeta.name]?.rowLimit || LIMITS.MAX_RECENT_ROWS_PER_TABLE;

    try {
      workerLogger.info({ tableName: tableInfo.tableName, progress: `${tablesProcessed + 1}/${tablesToSync.length}` }, 
        `📊 [Oracle] Profiling ${tableInfo.tableName}...`);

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

      // Stable sourceId — mismo documento se actualiza si reconecta
      await getDataIngestionQueue().add('ingest', {
        userId,
        sourceTable: stableSourceTable('profile', tableInfo.tableName),
        sourceId: stableSourceId(userId, 'profile', tableInfo.tableName),
        content: profileDoc,
        metadata: {
          ingestion_source: 'oracle_polling', job_type: 'table_profile',
          table_name: tableInfo.tableName, total_rows: totalRows,
          recent_rows_ingested: recentRows.length,
        },
      });

      totalDocuments++;
      tablesProcessed++;
      await job.updateProgress(Math.floor((tablesProcessed / tablesToSync.length) * 100));
    } catch (err: any) {
      tablesFailed++;
      workerLogger.error({ tableName: tableInfo.tableName, error: err.message?.substring(0, 200) }, `❌ [Oracle] Failed to profile ${tableInfo.tableName}`);
    }
  }

  await updateCredentialStatus(credentialId, 'verified', {
    last_full_sync: new Date().toISOString(),
    last_sync_stats: {
      strategy: 'smart_profile', tables_processed: tablesProcessed, tables_failed: tablesFailed,
      documents_generated: totalDocuments, rows_ingested: totalRowsIngested,
      freshness_window_days: LIMITS.DATA_FRESHNESS_DAYS,
      duration_ms: Date.now() - new Date(jobData.triggeredAt || Date.now()).getTime(),
    },
  });

  // Schedule next incremental sync
  await scheduleNextIncrementalSync(jobData);

  workerLogger.info({ userId, tablesProcessed, tablesFailed, totalDocuments, totalRowsIngested }, '✅ [Oracle] Smart sync complete');
}

// ============================================================================
// SINGLE TABLE PROFILE
// ============================================================================

async function handleSingleTableProfile(adapter: OracleAdapter, jobData: OracleJobData, tableName: string): Promise<void> {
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
    sourceTable: stableSourceTable('profile', tableName),
    sourceId: stableSourceId(userId, 'profile', tableName),
    content: profileDoc,
    metadata: { ingestion_source: 'oracle_polling', job_type: 'table_profile', table_name: tableName, total_rows: totalRows },
  });

  workerLogger.info({ userId, tableName, totalRows, recentRows: recentRows.length }, `✅ [Oracle] Table profile complete`);
}

// ============================================================================
// INCREMENTAL SYNC — Solo sincroniza tablas seleccionadas
// ============================================================================

async function handleIncrementalSync(adapter: OracleAdapter, jobData: OracleJobData, metadata: any, job: Job<OracleJobData>): Promise<void> {
  const { credentialId, userId } = jobData;
  const allTables = metadata?.tables || [];
  const selectedTables: string[] = metadata?.selected_tables || [];
  const lastSync = metadata?.last_incremental_sync || metadata?.last_full_sync;

  // Si no hay sync previo, hacer full sync
  if (!lastSync) return handleSmartSync(adapter, jobData, metadata, job);

  // Solo sincronizar tablas seleccionadas que tienen timestamp
  const tablesWithTimestamp = allTables.filter((t: any) =>
    t.has_timestamp && t.timestamp_column && selectedTables.includes(t.name)
  );
  
  if (tablesWithTimestamp.length === 0) {
    // Si no hay tablas con timestamp, hacer full sync
    return handleSmartSync(adapter, jobData, metadata, job);
  }

  workerLogger.info({ userId, tablesCount: tablesWithTimestamp.length, since: lastSync }, '🔄 [Oracle] Starting incremental sync...');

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
        catch { aggregations = '(Aggregation unavailable)'; }

        const sampleRows = await adapter.getSampleRows(tableMeta.name, tableInfo.schema, LIMITS.SAMPLE_ROWS);
        const profileDoc = generateTableProfile(tableMeta.name, tableInfo.schema, tableInfo.columns, aggregations, sampleRows, recentRows, totalRows);

        await getDataIngestionQueue().add('ingest', {
          userId,
          sourceTable: stableSourceTable('profile', tableMeta.name),
          sourceId: stableSourceId(userId, 'profile', tableMeta.name),
          content: profileDoc,
          metadata: { ingestion_source: 'oracle_polling', job_type: 'incremental_profile', table_name: tableMeta.name, changes: recentRows.length },
        });

        totalChanges += recentRows.length;
      }
    } catch (err: any) {
      workerLogger.error({ tableName: tableMeta.name, error: err.message?.substring(0, 200) }, `❌ [Oracle] Incremental failed for ${tableMeta.name}`);
    }
  }

  await updateCredentialStatus(credentialId, 'verified', {
    last_incremental_sync: new Date().toISOString(),
    last_incremental_changes: totalChanges,
  });

  // Schedule next
  await scheduleNextIncrementalSync(jobData);

  workerLogger.info({ userId, totalChanges }, '✅ [Oracle] Incremental sync complete');
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function createOraclePollingWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processOracleJob, {
    connection: createRedisConnection(),
    concurrency: parseInt(process.env.ORACLE_POLLING_CONCURRENCY || '2', 10),
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, jobType: job.data.jobType }, '✅ [Oracle] Job completed');
  });
  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, jobType: job?.data.jobType, error: err.message?.substring(0, 200) }, '❌ [Oracle] Job failed');
  });
  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, '[Oracle] Worker error');
  });

  workerLogger.info('🚀 [Oracle] Polling worker started');
  return worker;
}

export default createOraclePollingWorker;