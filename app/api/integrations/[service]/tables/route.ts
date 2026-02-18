// app/api/integrations/[service]/tables/route.ts
/**
 * Database Table Selection API
 * 
 * GET  → Returns discovered tables for a credential (runs discovery inline if needed)
 * PUT  → Saves user's table selections and triggers selective sync
 * 
 * v3.6: PUT now accepts outputFolder and persists it to credential metadata
 *       so DatasetWriter can find it during sync execution
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import crypto from 'crypto';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// DECRYPTION (same as workers)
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
// INLINE TABLE DISCOVERY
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
      case 'mysql': {
        const mysql = await import('mysql2/promise');
        const conn = await mysql.createConnection({
          host: credentials.host,
          port: parseInt(credentials.port) || 3306,
          user: credentials.user,
          password: credentials.password,
          database: credentials.database,
          connectTimeout: 15000,
        });

        const [tablesResult] = await conn.execute(`
          SELECT 
            TABLE_NAME as name,
            TABLE_SCHEMA as \`schema\`,
            TABLE_ROWS as \`rows\`
          FROM information_schema.TABLES 
          WHERE TABLE_SCHEMA = ? 
            AND TABLE_TYPE = 'BASE TABLE'
          ORDER BY TABLE_NAME
        `, [credentials.database]);

        const tables: DiscoveredTable[] = [];
        
        for (const row of tablesResult as any[]) {
          const [columnsResult] = await conn.execute(`
  SELECT 
    COUNT(*) as col_count,
    MAX(CASE WHEN DATA_TYPE IN ('datetime', 'timestamp', 'date') THEN COLUMN_NAME END) as ts_col
  FROM information_schema.COLUMNS 
  WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
`, [credentials.database, row.name]);
          
          const colInfo = (columnsResult as any[])[0];
          
          tables.push({
            name: row.name,
            schema: row.schema,
            rows: row.rows || 0,
            columns_count: colInfo?.col_count || 0,
            has_timestamp: !!colInfo?.ts_col,
            timestamp_column: colInfo?.ts_col || undefined,
          });
        }

        await conn.end();
        return { tables };
      }

      case 'postgresql': {
        const { Pool } = await import('pg');
        const pool = new Pool({
          host: credentials.host,
          port: parseInt(credentials.port) || 5432,
          user: credentials.user || 'postgres',
          password: credentials.password,
          database: credentials.database || 'postgres',
          ssl: credentials.ssl !== false ? { rejectUnauthorized: false } : undefined,
          connectionTimeoutMillis: 15000,
        });

        const client = await pool.connect();

        const tablesQuery = await client.query(`
          SELECT 
            t.table_name as name,
            t.table_schema as schema,
            COALESCE(s.n_live_tup, 0) as rows
          FROM information_schema.tables t
          LEFT JOIN pg_stat_user_tables s ON t.table_name = s.relname
          WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
            AND t.table_type = 'BASE TABLE'
          ORDER BY t.table_name
        `);

        const tables: DiscoveredTable[] = [];

        for (const row of tablesQuery.rows) {
          const colQuery = await client.query(`
            SELECT 
              COUNT(*) as col_count,
              MAX(CASE WHEN data_type IN ('timestamp without time zone', 'timestamp with time zone', 'date') 
                  THEN column_name END) as ts_col
            FROM information_schema.columns 
            WHERE table_schema = $1 AND table_name = $2
          `, [row.schema, row.name]);

          const colInfo = colQuery.rows[0];

          tables.push({
            name: row.name,
            schema: row.schema,
            rows: parseInt(row.rows) || 0,
            columns_count: parseInt(colInfo?.col_count) || 0,
            has_timestamp: !!colInfo?.ts_col,
            timestamp_column: colInfo?.ts_col || undefined,
          });
        }

        client.release();
        await pool.end();
        return { tables };
      }

      case 'supabase': {
        const host = credentials.host;
        const serviceRole = credentials.serviceRole;

        const res = await fetch(`${host}/rest/v1/`, {
          headers: {
            'apikey': serviceRole,
            'Authorization': `Bearer ${serviceRole}`,
          },
        });

        if (!res.ok) {
          return { tables: [], error: `Supabase API error: ${res.status}` };
        }

        const data = await res.json();
        
        const tableNames = Object.keys(data?.paths || {})
          .filter(p => p.startsWith('/') && !p.includes('{'))
          .map(p => p.replace('/', ''));

        const tables: DiscoveredTable[] = tableNames.map(name => ({
          name,
          schema: 'public',
          rows: 0,
          columns_count: 0,
          has_timestamp: false,
        }));

        return { tables };
      }

      case 'sqlserver': {
        const mssql = await import('mssql');
        
        const host = credentials.host || credentials.server;
        if (!host) {
          return { tables: [], error: 'Host/Server is required' };
        }

        const config = {
          server: host,
          port: parseInt(credentials.port) || 1433,
          user: credentials.user,
          password: credentials.password,
          database: credentials.database,
          options: {
            encrypt: credentials.encrypt !== false,
            trustServerCertificate: true,
            connectTimeout: 15000,
            requestTimeout: 30000,
          },
        };

        const pool = await mssql.connect(config);

        const tablesResult = await pool.request().query(`
          SELECT 
            t.TABLE_NAME, t.TABLE_SCHEMA,
            ISNULL(p.rows, 0) AS estimated_rows
          FROM INFORMATION_SCHEMA.TABLES t
          LEFT JOIN sys.partitions p 
            ON p.object_id = OBJECT_ID(t.TABLE_SCHEMA + '.' + t.TABLE_NAME) 
            AND p.index_id IN (0, 1)
          WHERE t.TABLE_TYPE = 'BASE TABLE'
            AND t.TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')
          ORDER BY p.rows DESC
        `);

        const tables: DiscoveredTable[] = [];

        for (const row of tablesResult.recordset) {
          if (row.TABLE_NAME.startsWith('sys') || row.TABLE_NAME.startsWith('__') || row.TABLE_NAME.startsWith('dt_')) {
            continue;
          }

          try {
            const colsResult = await pool.request()
              .input('tableName', row.TABLE_NAME)
              .input('tableSchema', row.TABLE_SCHEMA)
              .query(`
                SELECT 
                  COUNT(*) as col_count,
                  MAX(CASE WHEN DATA_TYPE IN ('datetime', 'datetime2', 'date', 'smalldatetime', 'datetimeoffset') 
                      THEN COLUMN_NAME END) as ts_col
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME = @tableName AND TABLE_SCHEMA = @tableSchema
              `);

            const colInfo = colsResult.recordset[0];

            tables.push({
              name: row.TABLE_NAME,
              schema: row.TABLE_SCHEMA,
              rows: row.estimated_rows || 0,
              columns_count: parseInt(colInfo?.col_count) || 0,
              has_timestamp: !!colInfo?.ts_col,
              timestamp_column: colInfo?.ts_col || undefined,
            });
          } catch (err: any) {
            console.warn(`[Tables API] Skipping table ${row.TABLE_NAME}:`, err.message);
          }
        }

        await pool.close();
        return { tables };
      }

      // =====================================================================
      // ORACLE - INLINE DISCOVERY (v3.5)
      // =====================================================================
      case 'oracle': {
        const oracledb = await import('oracledb');
        
        try { 
          oracledb.default.initOracleClient?.(); 
        } catch { 
          /* thin mode - no Oracle Client needed */ 
        }
        
        oracledb.default.outFormat = oracledb.default.OUT_FORMAT_OBJECT;
        oracledb.default.autoCommit = true;

        // Build connection string
        let connStr = credentials.connectionString;
        if (!connStr) {
          const host = credentials.host || 'localhost';
          const port = credentials.port || 1521;
          if (credentials.serviceName) {
            connStr = `${host}:${port}/${credentials.serviceName}`;
          } else if (credentials.sid) {
            connStr = `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${credentials.sid})))`;
          } else {
            connStr = `${host}:${port}/ORCL`;
          }
        }

        console.log(`[Tables API] Oracle connecting as ${credentials.user}...`);

        const conn = await oracledb.default.getConnection({
          user: credentials.user,
          password: credentials.password,
          connectionString: connStr,
        });

        const owner = credentials.user.toUpperCase();

        console.log(`[Tables API] Oracle connected, discovering tables for owner: ${owner}`);

        const tablesResult = await conn.execute(`
          SELECT 
            t.TABLE_NAME,
            t.OWNER,
            NVL(t.NUM_ROWS, 0) AS ESTIMATED_ROWS
          FROM ALL_TABLES t
          WHERE t.OWNER = :owner
            AND t.TABLE_NAME NOT LIKE 'SYS_%' 
            AND t.TABLE_NAME NOT LIKE 'MLOG$%'
            AND t.TABLE_NAME NOT LIKE 'RUPD$%' 
            AND t.TABLE_NAME NOT LIKE 'BIN$%'
            AND t.TABLE_NAME NOT LIKE 'DBTOOLS$%'
            AND t.TABLE_NAME NOT LIKE 'AQ$%'
          ORDER BY t.NUM_ROWS DESC NULLS LAST
          FETCH FIRST 50 ROWS ONLY
        `, { owner });

        const tables: DiscoveredTable[] = [];

        for (const row of (tablesResult.rows || []) as any[]) {
          const tableName = row.TABLE_NAME;
          const tableOwner = row.OWNER;

          try {
            const colsResult = await conn.execute(`
              SELECT 
                COUNT(*) AS COL_COUNT,
                MAX(CASE WHEN DATA_TYPE IN ('DATE', 'TIMESTAMP', 'TIMESTAMP(6)', 'TIMESTAMP WITH TIME ZONE', 'TIMESTAMP WITH LOCAL TIME ZONE') 
                    THEN COLUMN_NAME END) AS TS_COL
              FROM ALL_TAB_COLUMNS
              WHERE OWNER = :owner AND TABLE_NAME = :tableName
            `, { owner: tableOwner, tableName });

            const colInfo = (colsResult.rows as any[])?.[0];

            tables.push({
              name: tableName,
              schema: tableOwner,
              rows: row.ESTIMATED_ROWS || 0,
              columns_count: colInfo?.COL_COUNT || 0,
              has_timestamp: !!colInfo?.TS_COL,
              timestamp_column: colInfo?.TS_COL || undefined,
            });
          } catch (err: any) {
            console.warn(`[Tables API] Oracle: Skipping table ${tableName}:`, err.message);
          }
        }

        await conn.close();
        
        console.log(`[Tables API] Oracle discovery complete: ${tables.length} tables found for ${owner}`);
        
        return { tables };
      }

      case 'dynamodb': {
        const { DynamoDBClient, ListTablesCommand, DescribeTableCommand } = 
          await import('@aws-sdk/client-dynamodb') as typeof import('@aws-sdk/client-dynamodb');

        const client = new DynamoDBClient({
          region: credentials.region,
          credentials: {
            accessKeyId: credentials.accessKeyId,
            secretAccessKey: credentials.secretAccessKey,
            sessionToken: credentials.sessionToken,
          },
          ...(credentials.endpoint ? { endpoint: credentials.endpoint } : {}),
        });

        const listResponse = await client.send(new ListTablesCommand({}));
        const tableNames = listResponse.TableNames || [];

        const tables: DiscoveredTable[] = [];

        for (const tableName of tableNames.slice(0, 50)) {
          try {
            const describeResponse = await client.send(
              new DescribeTableCommand({ TableName: tableName })
            );
            const table = describeResponse.Table;

            tables.push({
              name: tableName,
              schema: credentials.region,
              rows: table?.ItemCount || 0,
              columns_count: table?.AttributeDefinitions?.length || 0,
              has_timestamp: false,
              timestamp_column: undefined,
            });
          } catch (err: any) {
            console.warn(`[Tables API] DynamoDB: Skipping table ${tableName}:`, err.message);
          }
        }

        client.destroy();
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
// GET — List discovered tables for a service
// ============================================================================

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const { service } = await params;
  const credentialId = request.nextUrl.searchParams.get('credentialId');
  const userId = request.nextUrl.searchParams.get('userId');
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === 'true';

  if (!credentialId) {
    return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
  }

  let query = supabaseAdmin
    .from('user_credentials')
    .select('id, user_id, metadata, encrypted_data, updated_at')
    .eq('id', credentialId)
    .eq('service_type', service);

  if (userId) {
    query = query.eq('user_id', userId);
  }

  const { data: credential, error } = await query.single();

  if (error || !credential) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  const metadata = credential.metadata as Record<string, any> || {};
  let tables = metadata.tables || [];
  const selectedTables = metadata.selected_tables || [];
  const syncConfig = metadata.sync_config || {};
  let discoveredAt = metadata.discovered_at;

  // ── Fresh discovery: when no cache OR when refresh=true (re-query actual source) ──
  const needsDiscovery = forceRefresh || !discoveredAt || tables.length === 0;

  if (needsDiscovery) {
    console.log(`[Tables API] ${forceRefresh ? 'Forced refresh' : 'No cache'} for ${service}, running inline discovery...`);
    
    try {
      const credentials = decryptCredentials(credential.encrypted_data);
      const result = await discoverTablesInline(service, credentials);
      
      if (result.error) {
        console.error(`[Tables API] Discovery error:`, result.error);
      }
      
      tables = result.tables;
      discoveredAt = new Date().toISOString();

      const updatedMetadata = {
        ...metadata,
        tables,
        discovered_at: discoveredAt,
        status: tables.length > 0 ? 'discovery_complete' : 'no_tables',
        ...(forceRefresh ? { last_refreshed_at: discoveredAt } : {}),
      };

      await supabaseAdmin
        .from('user_credentials')
        .update({ 
          metadata: updatedMetadata, 
          updated_at: new Date().toISOString() 
        })
        .eq('id', credentialId);

      console.log(`[Tables API] Inline discovery complete: ${tables.length} tables found`);

    } catch (discErr: any) {
      console.error(`[Tables API] Inline discovery failed:`, discErr.message);
      return NextResponse.json({
        credentialId: credential.id,
        status: 'error',
        tables: [],
        selectedTables: [],
        error: discErr.message,
        message: 'Could not discover tables. Check your connection settings.',
      });
    }
  }

  if (tables.length === 0) {
    return NextResponse.json({
      credentialId: credential.id,
      status: 'no_tables',
      tables: [],
      selectedTables: [],
      syncConfig: {},
      discoveredAt,
      totalTables: 0,
      message: 'No tables found in this database.',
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
    selectedTables,
    syncConfig,
    discoveredAt,
    totalTables: tables.length,
    lastSyncAt: metadata.last_full_sync || metadata.last_incremental_sync || null,
    // v3.6: Include output_folder so frontend can read it
    credential: {
      output_folder: metadata.output_folder || null,
    },
  });
}

// ============================================================================
// PUT — Save table selections and trigger selective sync
// v3.6: Now accepts outputFolder and persists to credential metadata
// ============================================================================

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const { service } = await params;

  const body = await request.json();
  // v3.6 FIX 1: Added outputFolder to destructured body
  const { userId, credentialId, selectedTables, syncConfig, outputFolder } = body;

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  if (!credentialId || !Array.isArray(selectedTables)) {
    return NextResponse.json({ error: 'credentialId and selectedTables[] required' }, { status: 400 });
  }

  const MAX_TABLES = 20;
  const MAX_ROWS_PER_TABLE = 500;

  if (selectedTables.length > MAX_TABLES) {
    return NextResponse.json({ 
      error: `Maximum ${MAX_TABLES} tables allowed. You selected ${selectedTables.length}.` 
    }, { status: 400 });
  }

  const finalSyncConfig: Record<string, any> = {};
  for (const table of selectedTables) {
    finalSyncConfig[table] = {
      enabled: true,
      rowLimit: Math.min(
        syncConfig?.[table]?.rowLimit || MAX_ROWS_PER_TABLE, 
        MAX_ROWS_PER_TABLE
      ),
      includeAggregations: syncConfig?.[table]?.includeAggregations ?? true,
      includeSampleRows: syncConfig?.[table]?.includeSampleRows ?? true,
    };
  }

  const { data: current } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (!current) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  const updatedMetadata = {
    ...(current.metadata as Record<string, any> || {}),
    selected_tables: selectedTables,
    sync_config: finalSyncConfig,
    tables_selected_at: new Date().toISOString(),
    // v3.6 FIX 2: Persist outputFolder to credential metadata
    // so DatasetWriter can find it during sync execution
    ...(outputFolder ? { output_folder: {
      projectId: outputFolder.projectId,
      folderId: outputFolder.folderId,
      folderPath: outputFolder.folderPath,
    }} : {}),
  };

  await supabaseAdmin
    .from('user_credentials')
    .update({ metadata: updatedMetadata, updated_at: new Date().toISOString() })
    .eq('id', credentialId);

  // Trigger selective sync (non-blocking)
  try {
    const queueName = `${service}-polling`;
    const queue = new Queue(queueName, { connection: getRedisConnection() });
    await queue.add(`${service}-selective-sync-${credentialId}`, {
      credentialId,
      userId,
      serviceType: service,
      jobType: 'full_sync',
      triggeredAt: new Date().toISOString(),
    }, { priority: 1 });

    console.log(`[Tables API] Enqueued selective sync for ${service} with ${selectedTables.length} tables`);
  } catch (e) {
    console.warn('[Tables API] Queue not available:', e);
  }

  return NextResponse.json({
    success: true,
    selectedTables,
    syncConfig: finalSyncConfig,
    message: `${selectedTables.length} tables selected. Sync starting...`,
  });
}