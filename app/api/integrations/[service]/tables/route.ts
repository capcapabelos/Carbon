// app/api/integrations/[service]/tables/route.ts
/**
 * Database Table Selection API — v4.0
 *
 * v4.0 CHANGES (from v3.7):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - MAX_TABLES = 20 hard cap → configurable safety limit (default 500)
 *   - MAX_ROWS_PER_TABLE = 500 hard cap → configurable per table, default 1000
 *   - N+1 column discovery (1 query per table) → batched single query
 *
 * ADDED:
 *   - Batched column discovery for MySQL, PostgreSQL, SQL Server, Oracle
 *     One query returns columns for ALL tables → O(1) instead of O(N)
 *   - Safety limit configurable via TABLES_SAFETY_LIMIT (env or default)
 *   - Row limit per table aligned with base-polling-worker v7.0 defaults
 *   - Oracle discovery: removed FETCH FIRST 50 cap → returns all user tables
 *
 * UNCHANGED:
 *   - GET handler logic (cache, refresh, response shape)
 *   - PUT handler logic (save selections, trigger sync)
 *   - Decryption, Graph token helper, CosmosDB auth
 *   - Supabase, DynamoDB, Excel, Azure discovery (no N+1 issue)
 *   - All response contracts (frontend needs ZERO changes)
 *
 * BOTTLENECKS RESOLVED:
 *   B1  — MAX_TABLES=20 hard cap → removed, default 500
 *   B2  — MAX_ROWS_PER_TABLE=500 → configurable, default 1000
 *   B3  — N+1 column discovery → single batched query per service
 *
 * PERFORMANCE (200 tables):
 *   v3.7: 200 tables × 1 column query = 200 sequential queries (~30s)
 *   v4.0: 1 tables query + 1 columns query = 2 queries (~200ms)
 */

import { NextRequest, NextResponse } from 'next/server';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import crypto from 'crypto';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS as supabaseAdmin, withRLSContext } from '@/lib/db/supabase-rls';

// ============================================================================
// CONFIGURABLE LIMITS
// ============================================================================

/**
 * Safety limit — prevents accidental selection of thousands of tables.
 * This is NOT a business/plan limit. Plan-based limits should be enforced
 * upstream (e.g., middleware checking user subscription tier).
 *
 * The worker (base-polling-worker v7.0) has no table cap at all —
 * it processes whatever selectedTables contains. This limit only
 * guards the API endpoint from unreasonable requests.
 */
const TABLES_SAFETY_LIMIT = parseInt(process.env.TABLES_SAFETY_LIMIT || '500', 10);

/**
 * Default row limit per table when the user doesn't configure one.
 * Aligned with base-polling-worker v8.0 LIMITS.DEFAULT_ROWS_PER_TABLE (Capa 1).
 * The worker's MAX_ROWS_PER_TABLE acts as the absolute ceiling.
 */
const DEFAULT_ROWS_PER_TABLE = 10_000;

/**
 * Maximum row limit a user can configure per table via the API.
 * Aligned with base-polling-worker v8.0 LIMITS.MAX_ROWS_PER_TABLE (Capa 1).
 * Postgres + jsonb scales comfortably to ~10M rows per dataset with our
 * unique composite index. Beyond that, users should rely on incremental
 * sync runs that pick up where the previous one left off.
 */
const MAX_ROWS_PER_TABLE = 10_000_000;

// ============================================================================
// DECRYPTION (unchanged)
// ============================================================================

function decryptCredentials(encryptedData: any): Record<string, any> {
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
// GRAPH TOKEN HELPER (unchanged)
// ============================================================================

async function getGraphToken(credentials: Record<string, any>): Promise<string | null> {
  if (credentials.accessToken) return credentials.accessToken;
  const { clientId, clientSecret, tenantId = 'common' } = credentials;
  if (!clientId || !clientSecret) return null;
  try {
    const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId, client_secret: clientSecret,
        scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
      }).toString(),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.access_token || null;
  } catch {
    return null;
  }
}

// ============================================================================
// COSMOS DB AUTH HELPER (unchanged)
// ============================================================================

function generateCosmosAuthToken(
  verb: string, resourceType: string, resourceLink: string,
  dateStr: string, masterKey: string
): string {
  const text = `${verb}\n${resourceType}\n${resourceLink}\n${dateStr.toLowerCase()}\n\n`;
  const keyBuf = Buffer.from(masterKey, 'base64');
  const hmac = crypto.createHmac('sha256', keyBuf);
  hmac.update(Buffer.from(text, 'utf8'));
  const signature = hmac.digest('base64');
  return encodeURIComponent(`type=master&ver=1.0&sig=${signature}`);
}

// ============================================================================
// HBASE REST GATEWAY (Stargate) — base URL + auth headers from the credential
// (mirrors the connect/test probe; reused for discovery + preview).
// ============================================================================

function hbaseRestTarget(credentials: Record<string, any>): { baseUrl: string; headers: Record<string, string> } {
  let base = String(credentials.server || credentials.host || '').trim().replace(/\/+$/, '');
  if (base && !/^https?:\/\//i.test(base)) base = `http://${base}`;
  const u = new URL(base || 'http://localhost:8080');
  if (credentials.port) u.port = String(credentials.port);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if ((credentials.authScheme || 'Basic') === 'Basic' && credentials.user) {
    headers.Authorization = 'Basic ' + Buffer.from(`${credentials.user}:${credentials.password || ''}`).toString('base64');
  }
  return { baseUrl: u.toString().replace(/\/+$/, ''), headers };
}

// ============================================================================
// COLUMN INFO HELPER TYPE
// ============================================================================

interface ColumnInfo {
  col_count: number;
  ts_col: string | null;
}

// ============================================================================
// INLINE TABLE DISCOVERY — v4.0: Batched column queries
// ============================================================================

interface DiscoveredTable {
  name: string;
  schema: string;
  rows: number;
  columns_count: number;
  has_timestamp: boolean;
  timestamp_column?: string;
}

async function discoverTablesInline(
  service: string,
  credentials: Record<string, any>
): Promise<{ tables: DiscoveredTable[]; error?: string }> {
  try {
    switch (service) {

      // ================================================================
      // MYSQL — v4.0: Single batched column query
      //
      // v3.7: for each table → SELECT COUNT(*), MAX(CASE...) per table
      // v4.0: one query returns col_count + ts_col for ALL tables at once
      // ================================================================
      case 'mysql': {
        const mysql = await import('mysql2/promise');
        const conn = await mysql.createConnection({
          host: credentials.host, port: parseInt(credentials.port) || 3306,
          user: credentials.user, password: credentials.password,
          database: credentials.database, connectTimeout: 15000,
        });

        // Query 1: All tables with row estimates
        const [tablesResult] = await conn.execute(`
          SELECT TABLE_NAME as name, TABLE_SCHEMA as \`schema\`, TABLE_ROWS as \`rows\`
          FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
          ORDER BY TABLE_NAME
        `, [credentials.database]);

        // Query 2: Column info for ALL tables in one shot
        const [columnsResult] = await conn.execute(`
          SELECT
            TABLE_NAME as table_name,
            COUNT(*) as col_count,
            MAX(CASE WHEN DATA_TYPE IN ('datetime', 'timestamp', 'date') THEN COLUMN_NAME END) as ts_col
          FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = ?
          GROUP BY TABLE_NAME
        `, [credentials.database]);

        // Build lookup map
        const colMap = new Map<string, ColumnInfo>();
        for (const row of columnsResult as any[]) {
          colMap.set(row.table_name, {
            col_count: row.col_count || 0,
            ts_col: row.ts_col || null,
          });
        }

        // Merge
        const tables: DiscoveredTable[] = (tablesResult as any[]).map(row => {
          const colInfo = colMap.get(row.name);
          return {
            name: row.name,
            schema: row.schema,
            rows: row.rows || 0,
            columns_count: colInfo?.col_count || 0,
            has_timestamp: !!colInfo?.ts_col,
            timestamp_column: colInfo?.ts_col || undefined,
          };
        });

        await conn.end();
        return { tables };
      }

      // ================================================================
      // POSTGRESQL — v4.0: Single batched column query
      // ================================================================
      case 'postgresql': {
        const { Pool } = await import('pg');
        const pool = new Pool({
          host: credentials.host, port: parseInt(credentials.port) || 5432,
          user: credentials.user || 'postgres', password: credentials.password,
          database: credentials.database || 'postgres',
          ssl: credentials.ssl !== false ? { rejectUnauthorized: false } : undefined,
          connectionTimeoutMillis: 15000,
        });
        const client = await pool.connect();

        // Query 1: All tables with row estimates
        const tablesQuery = await client.query(`
          SELECT t.table_name as name, t.table_schema as schema, COALESCE(s.n_live_tup, 0) as rows
          FROM information_schema.tables t
          LEFT JOIN pg_stat_user_tables s ON t.table_name = s.relname AND t.table_schema = s.schemaname
          WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema') AND t.table_type = 'BASE TABLE'
          ORDER BY t.table_name
        `);

        // Query 2: Column info for ALL user tables in one shot
        const columnsQuery = await client.query(`
          SELECT
            table_schema, table_name,
            COUNT(*) as col_count,
            MAX(CASE WHEN data_type IN ('timestamp without time zone', 'timestamp with time zone', 'date') THEN column_name END) as ts_col
          FROM information_schema.columns
          WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
          GROUP BY table_schema, table_name
        `);

        // Build lookup map: "schema.table" → column info
        const colMap = new Map<string, ColumnInfo>();
        for (const row of columnsQuery.rows) {
          colMap.set(`${row.table_schema}.${row.table_name}`, {
            col_count: parseInt(row.col_count) || 0,
            ts_col: row.ts_col || null,
          });
        }

        // Merge
        const tables: DiscoveredTable[] = tablesQuery.rows.map(row => {
          const colInfo = colMap.get(`${row.schema}.${row.name}`);
          return {
            name: row.name,
            schema: row.schema,
            rows: parseInt(row.rows) || 0,
            columns_count: colInfo?.col_count || 0,
            has_timestamp: !!colInfo?.ts_col,
            timestamp_column: colInfo?.ts_col || undefined,
          };
        });

        client.release();
        await pool.end();
        return { tables };
      }

      // (removed v6.0: case 'supabase' — no longer in sources stack;
      //  users with a Supabase project should connect via the PostgreSQL
      //  source using direct database credentials.)

      // ================================================================
      // SQL SERVER — v4.0: Single batched column query
      // ================================================================
      case 'sqlserver': {
        const mssql = await import('mssql');
        const host = credentials.host || credentials.server;
        if (!host) return { tables: [], error: 'Host/Server is required' };
        const pool = await mssql.connect({
          server: host, port: parseInt(credentials.port) || 1433,
          user: credentials.user, password: credentials.password, database: credentials.database,
          options: { encrypt: credentials.encrypt !== false, trustServerCertificate: true, connectTimeout: 15000, requestTimeout: 30000 },
        });

        // Query 1: All tables with row estimates
        const tablesResult = await pool.request().query(`
          SELECT t.TABLE_NAME, t.TABLE_SCHEMA, ISNULL(p.rows, 0) AS estimated_rows
          FROM INFORMATION_SCHEMA.TABLES t
          LEFT JOIN sys.partitions p ON p.object_id = OBJECT_ID(t.TABLE_SCHEMA + '.' + t.TABLE_NAME) AND p.index_id IN (0, 1)
          WHERE t.TABLE_TYPE = 'BASE TABLE' AND t.TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')
          ORDER BY p.rows DESC
        `);

        // Query 2: Column info for ALL tables in one shot
        const columnsResult = await pool.request().query(`
          SELECT
            TABLE_SCHEMA, TABLE_NAME,
            COUNT(*) as col_count,
            MAX(CASE WHEN DATA_TYPE IN ('datetime', 'datetime2', 'date', 'smalldatetime', 'datetimeoffset') THEN COLUMN_NAME END) as ts_col
          FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')
          GROUP BY TABLE_SCHEMA, TABLE_NAME
        `);

        // Build lookup map
        const colMap = new Map<string, ColumnInfo>();
        for (const row of columnsResult.recordset) {
          colMap.set(`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`, {
            col_count: row.col_count || 0,
            ts_col: row.ts_col || null,
          });
        }

        // Merge + filter system tables
        const tables: DiscoveredTable[] = [];
        for (const row of tablesResult.recordset) {
          if (row.TABLE_NAME.startsWith('sys') || row.TABLE_NAME.startsWith('__') || row.TABLE_NAME.startsWith('dt_')) continue;
          const colInfo = colMap.get(`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`);
          tables.push({
            name: row.TABLE_NAME,
            schema: row.TABLE_SCHEMA,
            rows: row.estimated_rows || 0,
            columns_count: colInfo?.col_count || 0,
            has_timestamp: !!colInfo?.ts_col,
            timestamp_column: colInfo?.ts_col || undefined,
          });
        }

        await pool.close();
        return { tables };
      }

      // ================================================================
      // ORACLE — v4.0: Single batched column query + no 50-table cap
      //
      // v3.7: FETCH FIRST 50 ROWS ONLY + N+1 column queries
      // v4.0: All user tables + single batched column query
      // ================================================================
      case 'oracle': {
        const oracledb = await import('oracledb');
        try { oracledb.default.initOracleClient?.(); } catch {}
        oracledb.default.outFormat = oracledb.default.OUT_FORMAT_OBJECT;
        oracledb.default.autoCommit = true;

        let connStr = credentials.connectionString;
        if (!connStr) {
          const host = credentials.host || 'localhost';
          const port = credentials.port || 1521;
          connStr = credentials.serviceName ? `${host}:${port}/${credentials.serviceName}` :
            credentials.sid ? `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${credentials.sid})))` :
            `${host}:${port}/ORCL`;
        }
        const conn = await oracledb.default.getConnection({
          user: credentials.user, password: credentials.password, connectionString: connStr,
        });
        const owner = credentials.user.toUpperCase();

        // Query 1: All user tables (no FETCH FIRST cap)
        const tablesResult = await conn.execute(`
          SELECT t.TABLE_NAME, t.OWNER, NVL(t.NUM_ROWS, 0) AS ESTIMATED_ROWS
          FROM ALL_TABLES t
          WHERE t.OWNER = :owner
            AND t.TABLE_NAME NOT LIKE 'SYS_%'
            AND t.TABLE_NAME NOT LIKE 'MLOG$%'
            AND t.TABLE_NAME NOT LIKE 'RUPD$%'
            AND t.TABLE_NAME NOT LIKE 'BIN$%'
            AND t.TABLE_NAME NOT LIKE 'DBTOOLS$%'
            AND t.TABLE_NAME NOT LIKE 'AQ$%'
          ORDER BY t.NUM_ROWS DESC NULLS LAST
        `, { owner });

        // Query 2: Column info for ALL owner's tables in one shot
        const columnsResult = await conn.execute(`
          SELECT
            TABLE_NAME,
            COUNT(*) AS COL_COUNT,
            MAX(CASE WHEN DATA_TYPE IN ('DATE', 'TIMESTAMP', 'TIMESTAMP(6)', 'TIMESTAMP WITH TIME ZONE') THEN COLUMN_NAME END) AS TS_COL
          FROM ALL_TAB_COLUMNS
          WHERE OWNER = :owner
          GROUP BY TABLE_NAME
        `, { owner });

        // Build lookup map
        const colMap = new Map<string, ColumnInfo>();
        for (const row of (columnsResult.rows || []) as any[]) {
          colMap.set(row.TABLE_NAME, {
            col_count: row.COL_COUNT || 0,
            ts_col: row.TS_COL || null,
          });
        }

        // Merge
        const tables: DiscoveredTable[] = ((tablesResult.rows || []) as any[]).map(row => {
          const colInfo = colMap.get(row.TABLE_NAME);
          return {
            name: row.TABLE_NAME,
            schema: row.OWNER,
            rows: row.ESTIMATED_ROWS || 0,
            columns_count: colInfo?.col_count || 0,
            has_timestamp: !!colInfo?.ts_col,
            timestamp_column: colInfo?.ts_col || undefined,
          };
        });

        await conn.close();
        return { tables };
      }

      // ================================================================
      // DYNAMODB (unchanged — no N+1 issue, DescribeTable is required)
      // ================================================================
      case 'dynamodb': {
        const { DynamoDBClient, ListTablesCommand, DescribeTableCommand } = await import('@aws-sdk/client-dynamodb') as typeof import('@aws-sdk/client-dynamodb');
        const client = new DynamoDBClient({
          region: credentials.region,
          credentials: { accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey, sessionToken: credentials.sessionToken },
          ...(credentials.endpoint ? { endpoint: credentials.endpoint } : {}),
        });
        const listResponse = await client.send(new ListTablesCommand({}));
        const tables: DiscoveredTable[] = [];
        for (const tableName of (listResponse.TableNames || [])) {
          try {
            const desc = await client.send(new DescribeTableCommand({ TableName: tableName }));
            tables.push({
              name: tableName, schema: credentials.region, rows: desc.Table?.ItemCount || 0,
              columns_count: desc.Table?.AttributeDefinitions?.length || 0,
              has_timestamp: false,
            });
          } catch {}
        }
        client.destroy();
        return { tables };
      }

      // ================================================================
      // AMAZON S3 — prefix→dataset discovery (delegates to S3Adapter)
      // ================================================================
      case 's3': {
        const { S3Adapter } = await import('@/lib/workers/adapters/cloud/s3-adapter');
        const adapter = new S3Adapter();
        try {
          await adapter.connect(credentials);
          const schemas = await adapter.discoverTables();
          const tables: DiscoveredTable[] = schemas.map(s => ({
            name: s.tableName,
            schema: s.schema,
            rows: s.estimatedRows,
            columns_count: s.columns.length,
            has_timestamp: false,
          }));
          return { tables };
        } catch (err: any) {
          return { tables: [], error: err.message };
        } finally {
          await adapter.disconnect();
        }
      }

      // ================================================================
      // MICROSOFT EXCEL (unchanged)
      // ================================================================
      case 'excel': {
        const token = await getGraphToken(credentials);
        if (!token) return { tables: [], error: 'Failed to obtain Microsoft Graph token' };

        const tables: DiscoveredTable[] = [];

        try {
          const searchUrl = `https://graph.microsoft.com/v1.0/me/drive/root/search(q='.xlsx')?$select=id,name,size,lastModifiedDateTime&$top=20`;
          const res = await fetch(searchUrl, {
            headers: { 'Authorization': `Bearer ${token}` },
          });

          if (!res.ok) {
            return { tables: [], error: `Graph API ${res.status}` };
          }

          const data = await res.json();
          const files = data.value || [];

          for (const file of files.slice(0, 10)) {
            try {
              const sheetsUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${file.id}/workbook/worksheets`;
              const sheetsRes = await fetch(sheetsUrl, {
                headers: { 'Authorization': `Bearer ${token}` },
              });

              if (sheetsRes.ok) {
                const sheetsData = await sheetsRes.json();
                for (const sheet of (sheetsData.value || [])) {
                  tables.push({
                    name: `${file.id}:${sheet.name}`,
                    schema: file.name,
                    rows: 0,
                    columns_count: 0,
                    has_timestamp: false,
                  });
                }
              }
            } catch {
              // Skip workbooks that can't be opened
            }
          }
        } catch (err: any) {
          return { tables: [], error: err.message };
        }

        return { tables };
      }

      // ================================================================
      // AZURE CosmosDB (unchanged)
      // ================================================================
      case 'azure': {
        const { account, key, database: dbName } = credentials;
        if (!account || !key || !dbName) {
          return { tables: [], error: 'account, key, and database required' };
        }

        try {
          const dateStr = new Date().toUTCString();
          const resourceLink = `dbs/${dbName}`;
          const authToken = generateCosmosAuthToken('get', 'colls', resourceLink, dateStr, key);

          const url = `https://${account}.documents.azure.com/${resourceLink}/colls`;
          const res = await fetch(url, {
            headers: {
              'Authorization': authToken,
              'x-ms-version': '2018-12-31',
              'x-ms-date': dateStr,
            },
          });

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            return { tables: [], error: `CosmosDB ${res.status}: ${errText.substring(0, 200)}` };
          }

          const data = await res.json();
          const containers: any[] = data.DocumentCollections || [];

          const tables: DiscoveredTable[] = containers.map(c => ({
            name: c.id,
            schema: dbName,
            rows: 0,
            columns_count: 0,
            has_timestamp: true,
            timestamp_column: '_ts',
          }));

          return { tables };
        } catch (err: any) {
          return { tables: [], error: err.message };
        }
      }

      // ================================================================
      // HUBSPOT — v5.0: Delegated to the HubSpotAdapter
      //
      // HubSpot has 16 distinct resources (contacts, companies, deals,
      // tickets, products, line_items, notes, emails, calls, meetings,
      // tasks, deal_pipelines, ticket_pipelines, owners, lists,
      // email_events) each backed by a different REST endpoint with its
      // own pagination strategy and properties schema.
      //
      // Re-implementing all that inline would duplicate ~600 lines from
      // the adapter (HUBSPOT_RESOURCES config table + parallel /search
      // probes + HMAC retry helper + flattenCRMRow). Instead we delegate
      // directly to the adapter — which is the canonical pattern future
      // sources should follow once `discoverTablesInline` gets a proper
      // refactor to call adapters across the board.
      // ================================================================
      case 'hubspot': {
        try {
          const { HubSpotAdapter } = await import('@/lib/workers/adapters/cloud/hubspot-adapter');
          const adapter = new HubSpotAdapter();
          try {
            await adapter.connect(credentials as any);
            const tableSchemas = await adapter.discoverTables();
            const tables: DiscoveredTable[] = tableSchemas.map(t => ({
              name: t.tableName,
              schema: t.schema || 'hubspot',
              rows: t.estimatedRows,
              columns_count: t.columns.length,
              has_timestamp: t.hasTimestampColumn,
              timestamp_column: t.suggestedTimestampColumn,
            }));
            return { tables };
          } finally {
            await adapter.disconnect();
          }
        } catch (err: any) {
          return { tables: [], error: err.message };
        }
      }

      // ================================================================
      // APACHE HBASE — list tables via the REST gateway (Stargate)
      //
      // `GET /` returns every table name across namespaces ("ns:table" for
      // non-default namespaces, bare for the default one). Column families come
      // from the per-table schema, but listing those is N+1 and unnecessary for
      // the picker — the real cell columns are surfaced on preview (a scan).
      // ================================================================
      case 'hbase': {
        const { baseUrl, headers } = hbaseRestTarget(credentials);
        let res: Response;
        try {
          res = await fetch(`${baseUrl}/`, { headers });
        } catch (err: any) {
          return { tables: [], error: `Could not reach the HBase REST gateway: ${err?.message ?? err}` };
        }
        if (!res.ok) return { tables: [], error: `HBase REST responded ${res.status}` };
        const data = await res.json().catch(() => ({} as any));
        const names: string[] = Array.isArray(data?.table)
          ? data.table.map((t: any) => String(t?.name || '')).filter(Boolean)
          : [];
        const tables: DiscoveredTable[] = names.map((name) => ({
          name,
          schema: name.includes(':') ? name.split(':')[0] : 'default',
          rows: 0,
          columns_count: 0,
          has_timestamp: false,
        }));
        return { tables };
      }

      default:
        return { tables: [], error: `Discovery not implemented for ${service}` };
    }
  } catch (error: any) {
    console.error(`[Tables API] Discovery error for ${service}:`, error.message);
    return { tables: [], error: error.message };
  }
}

// ============================================================================
// GET — List discovered tables for a service (unchanged response contract)
// ============================================================================

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  return withRLSContext(() => handleGET(request, context));
}

async function handleGET(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { service } = await params;
  const credentialId = request.nextUrl.searchParams.get('credentialId');
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === 'true';

  if (!credentialId) {
    return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
  }

  // Always scope by session userId — never trust the client to specify
  const query = supabaseAdmin
    .from('user_credentials')
    .select('id, created_by, metadata, encrypted_data, updated_at')
    .eq('id', credentialId)
    .eq('service_type', service)
    ;

  const { data: credential, error } = await query.single();
  if (error || !credential) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  const metadata = credential.metadata as Record<string, any> || {};
  let tables = metadata.tables || [];
  const selectedTables = metadata.selected_tables || [];
  const syncConfig = metadata.sync_config || {};
  let discoveredAt = metadata.discovered_at;

  const needsDiscovery = forceRefresh || !discoveredAt || tables.length === 0;

  if (needsDiscovery) {
    console.log(`[Tables API] ${forceRefresh ? 'Forced refresh' : 'No cache'} for ${service}, running inline discovery...`);
    try {
      const credentials = decryptCredentials(credential.encrypted_data);
      const result = await discoverTablesInline(service, credentials);
      if (result.error) console.error(`[Tables API] Discovery error:`, result.error);

      tables = result.tables;
      discoveredAt = new Date().toISOString();

      await supabaseAdmin
        .from('user_credentials')
        .update({
          metadata: {
            ...metadata,
            tables,
            discovered_at: discoveredAt,
            status: tables.length > 0 ? 'discovery_complete' : 'no_tables',
            ...(forceRefresh ? { last_refreshed_at: discoveredAt } : {}),
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', credentialId);

      console.log(`[Tables API] Inline discovery complete: ${tables.length} tables found`);
    } catch (discErr: any) {
      console.error(`[Tables API] Inline discovery failed:`, discErr.message);
      return NextResponse.json({
        credentialId: credential.id, status: 'error', tables: [], selectedTables: [],
        error: discErr.message, message: 'Could not discover tables. Check your connection settings.',
      });
    }
  }

  if (tables.length === 0) {
    return NextResponse.json({
      credentialId: credential.id, status: 'no_tables', tables: [], selectedTables: [],
      syncConfig: {}, discoveredAt, totalTables: 0,
      message: service === 'excel' ? 'No Excel workbooks found in OneDrive.' :
        service === 'azure' ? 'No containers found in CosmosDB database.' :
        'No tables found in this database.',
    });
  }

  return NextResponse.json({
    credentialId: credential.id,
    status: 'ready',
    tables: tables.map((t: any) => ({
      name: t.name,
      schema: t.schema || 'public',
      estimatedRows: t.rows || 0,
      columnsCount: t.columns_count || 0,
      hasTimestamp: t.has_timestamp || false,
      timestampColumn: t.timestamp_column,
    })),
    selectedTables, syncConfig, discoveredAt, totalTables: tables.length,
    lastSyncAt: metadata.last_full_sync || metadata.last_incremental_sync || null,
    credential: { output_folder: metadata.output_folder || null },
  });
}

// ============================================================================
// PUT — Save table selections and trigger selective sync
//
// v4.0 changes:
//   - Safety limit replaces hard cap (default 500 instead of 20)
//   - Row limit per table: default 1000, max 50000 (aligned with worker v7.0)
//   - Response contract unchanged — frontend needs zero changes
// ============================================================================

/**
 * PUT /api/integrations/[service]/tables
 *
 * Camino Z: creates or updates a `sync` row in `project_files`. Each call
 * either creates a brand-new sync (no syncFileId in body) or updates an
 * existing one (syncFileId provided). The sync file's metadata is the single
 * source of truth for selectedTables, syncConfig, and outputFolder. The
 * polling worker reads from this file via job.data.syncFileId.
 *
 * Body:
 *   userId           — required
 *   credentialId     — required
 *   selectedTables   — required, array of table names
 *   syncConfig?      — optional per-table overrides
 *   outputFolder?    — { projectId, folderId, folderPath, projectName }
 *                       Required for create. If omitted on create, the source
 *                       file's location is used as default.
 *   syncFileId?      — if provided → UPDATE that sync file. Otherwise → CREATE.
 *   syncName?        — optional name for new syncs (default: "Sync N").
 */
export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  return withRLSContext(() => handlePUT(request, context));
}

async function handlePUT(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { service } = await params;
  const body = await request.json();
  const {
    credentialId,
    selectedTables,
    syncConfig,
    outputFolder,
    syncFileId,
    syncName,
  } = body;

  if (!credentialId || !Array.isArray(selectedTables)) {
    return NextResponse.json({ error: 'credentialId and selectedTables[] required' }, { status: 400 });
  }

  if (selectedTables.length > TABLES_SAFETY_LIMIT) {
    return NextResponse.json({
      error: `Safety limit: maximum ${TABLES_SAFETY_LIMIT} tables per connection. You selected ${selectedTables.length}.`,
    }, { status: 400 });
  }

  // Verify credential exists & belongs to user
  const { data: credential } = await supabaseAdmin
    .from('user_credentials')
    .select('id, created_by, service_type')
    .eq('id', credentialId)
    
    .single();
  if (!credential) return NextResponse.json({ error: 'Credential not found' }, { status: 404 });

  // Build sync config — each table gets its own row limit
  const finalSyncConfig: Record<string, any> = {};
  for (const table of selectedTables) {
    const userRowLimit = syncConfig?.[table]?.rowLimit || DEFAULT_ROWS_PER_TABLE;
    finalSyncConfig[table] = {
      enabled: true,
      rowLimit: Math.min(userRowLimit, MAX_ROWS_PER_TABLE),
      includeAggregations: syncConfig?.[table]?.includeAggregations ?? true,
      includeSampleRows: syncConfig?.[table]?.includeSampleRows ?? true,
    };
  }

  // ── Resolve outputFolder: explicit > existing sync's folder > source file's location ──
  let resolvedOutputFolder = outputFolder
    ? {
        projectId: outputFolder.projectId,
        folderId: outputFolder.folderId || null,
        folderPath: outputFolder.folderPath || null,
        projectName: outputFolder.projectName || null,
      }
    : null;

  // ── Look up the source file (it carries the canonical location for this credential) ──
  const { data: sourceFile } = await supabaseAdmin
    .from('project_files')
    .select('id, project_id, parent_id, metadata')
    
    .eq('type', 'source')
    .eq('source_id', credentialId)
    .eq('trash_status', 'active')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  let resultSyncFileId: string | null = null;

  if (syncFileId) {
    // ═══════════════════════════════════════════════════════════
    // UPDATE existing sync file
    // ═══════════════════════════════════════════════════════════
    const { data: existing } = await supabaseAdmin
      .from('project_files')
      .select('id, created_by, source_id, metadata, project_id, parent_id')
      .eq('id', syncFileId)
      .eq('type', 'sync')
      .eq('trash_status', 'active')
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Sync file not found or trashed' }, { status: 404 });
    }
    if (existing.created_by !== userId) {
      return NextResponse.json({ error: 'Sync file does not belong to user' }, { status: 403 });
    }
    if (existing.source_id !== credentialId) {
      return NextResponse.json({
        error: 'Sync file does not belong to this credential',
      }, { status: 400 });
    }

    // If outputFolder wasn't supplied, keep the existing one
    if (!resolvedOutputFolder) {
      const existingOutput = (existing.metadata as any)?.outputFolder;
      if (existingOutput) {
        resolvedOutputFolder = existingOutput;
      }
    }

    const updatedMetadata = {
      ...(existing.metadata as Record<string, any> || {}),
      selectedTables,
      syncConfig: finalSyncConfig,
      ...(resolvedOutputFolder ? { outputFolder: resolvedOutputFolder } : {}),
      tablesSelectedAt: new Date().toISOString(),
    };

    // Move the file in project_files if outputFolder changed
    const updates: Record<string, any> = {
      metadata: updatedMetadata,
      updated_at: new Date().toISOString(),
    };
    if (resolvedOutputFolder?.projectId && resolvedOutputFolder.projectId !== existing.project_id) {
      updates.project_id = resolvedOutputFolder.projectId;
    }
    if (
      resolvedOutputFolder &&
      (resolvedOutputFolder.folderId ?? null) !== (existing.parent_id ?? null)
    ) {
      updates.parent_id = resolvedOutputFolder.folderId || null;
    }

    const { error: updErr } = await supabaseAdmin
      .from('project_files')
      .update(updates)
      .eq('id', syncFileId);

    if (updErr) {
      console.error('[Tables API] Sync file update failed:', updErr);
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    resultSyncFileId = syncFileId;
  } else {
    // ═══════════════════════════════════════════════════════════
    // CREATE new sync file
    // ═══════════════════════════════════════════════════════════

    // Default outputFolder to source file's location if not provided
    if (!resolvedOutputFolder && sourceFile) {
      const sourceLocation = (sourceFile.metadata as any)?.location;
      resolvedOutputFolder = {
        projectId: sourceFile.project_id,
        folderId: sourceFile.parent_id || null,
        folderPath: sourceLocation?.folderPath || null,
        projectName: sourceLocation?.projectName || null,
      };
    }

    if (!resolvedOutputFolder?.projectId) {
      return NextResponse.json({
        error: 'outputFolder required (no source file found to derive default location)',
      }, { status: 400 });
    }

    // Auto-generate sync name if not provided.
    //
    // Format: `Batch sync · {content} · {date}`
    //   - 1 table  → content is the table name        e.g. "caretakers"
    //   - 2+ tables → content is "{N} datasets"        e.g. "10 datasets"
    //
    // Bounded at ~45 chars regardless of how many tables are in the sync.
    // The timestamp acts as the unique discriminator — no need for a running
    // counter (and no extra count(*) query).
    let resolvedSyncName = syncName;
    if (!resolvedSyncName) {
      const contentLabel = selectedTables.length === 1
        ? selectedTables[0]
        : `${selectedTables.length} datasets`;

      const now = new Date();
      const day = now.getDate();
      const monthAbbr = now.toLocaleString('es-ES', { month: 'short' }).replace('.', '');
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const dateLabel = `${day} ${monthAbbr} ${hh}:${mm}`;

      resolvedSyncName = `Batch sync · ${contentLabel} · ${dateLabel}`;
    }

    const { data: newSync, error: insertErr } = await supabaseAdmin
      .from('project_files')
      .insert({
        project_id: resolvedOutputFolder.projectId,
        workspace_id: workspaceId,
        created_by: userId,
        parent_id: resolvedOutputFolder.folderId || null,
        name: String(resolvedSyncName).trim(),
        type: 'sync',
        source_id: credentialId,
        metadata: {
          credentialId,
          sourceFileId: sourceFile?.id || null,
          service,
          selectedTables,
          syncConfig: finalSyncConfig,
          outputFolder: resolvedOutputFolder,
          scheduleStatus: 'manual',
          createdAt: new Date().toISOString(),
          tablesSelectedAt: new Date().toISOString(),
        },
      })
      .select('id')
      .single();

    if (insertErr) {
      console.error('[Tables API] Sync file create failed:', insertErr);
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }
    resultSyncFileId = newSync.id;
  }

  // ── Enqueue full_sync job for this specific sync file ──
  // The producer (this route, on Vercel) and the worker (on Railway) MUST share
  // the same Redis instance. If they diverge, the job is enqueued where no
  // worker listens and the sync silently never runs — so we log the Redis host
  // we enqueued to (compare against the worker's startup "Redis target" log) and
  // surface any enqueue failure instead of swallowing it.
  const redisHost = (() => {
    try { const u = new URL(process.env.REDIS_URL || ''); return `${u.hostname}:${u.port || '6379'}`; }
    catch { return process.env.REDIS_URL ? 'set(unparseable)' : 'unset'; }
  })();

  let dispatched = false;
  let dispatchError: string | null = null;
  const queueName = `${service}-polling`;
  try {
    const queue = new Queue(queueName, { connection: getRedisConnection() });
    await queue.add(
      `${service}-full-sync-${resultSyncFileId}`,
      {
        userId,
        credentialId,
        syncFileId: resultSyncFileId,
        serviceType: service,
        jobType: 'full_sync',
        triggeredAt: new Date().toISOString(),
      },
      {
        jobId: `full-sync-${resultSyncFileId}-${Date.now()}`,
        priority: 1,
      }
    );
    dispatched = true;
    console.log(`[Tables API] ✅ Enqueued full_sync → queue="${queueName}" redis=${redisHost} syncFile=${resultSyncFileId}`);
  } catch (e: any) {
    dispatchError = e?.message || String(e);
    console.error(`[Tables API] ❌ Enqueue FAILED → queue="${queueName}" redis=${redisHost}: ${dispatchError}`);
  }

  return NextResponse.json({
    success: true,
    syncFileId: resultSyncFileId,
    selectedTables,
    syncConfig: finalSyncConfig,
    outputFolder: resolvedOutputFolder,
    dispatched,
    queueName,
    redisHost,
    dispatchError,
    message: `${selectedTables.length} ${service === 'excel' ? 'sheets' : service === 'azure' ? 'containers' : 'tables'} selected. ${dispatched ? 'Sync starting…' : 'Sync queued (worker offline).'}`,
  });
}