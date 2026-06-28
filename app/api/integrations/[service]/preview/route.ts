// app/api/integrations/[service]/preview/route.ts
/**
 * Live Source Preview API
 * 
 * v2.0: +excel (Microsoft Graph workbook sheets), +azure (CosmosDB collections)
 */

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { ensurePrimaryKey } from '@/lib/schema/detectPrimaryKey';

// ============================================================================
// DECRYPTION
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
// SAFE ROW SERIALIZATION
// ============================================================================

function safeRow(row: Record<string, any>): Record<string, any> {
  const safe: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) {
      safe[key] = null;
    } else if (value instanceof Date) {
      safe[key] = value.toISOString();
    } else if (Buffer.isBuffer(value)) {
      safe[key] = value.toString('base64').substring(0, 100) + '...';
    } else if (typeof value === 'bigint') {
      safe[key] = value.toString();
    } else if (typeof value === 'object') {
      safe[key] = JSON.stringify(value).substring(0, 500);
    } else {
      safe[key] = value;
    }
  }
  return safe;
}

// ============================================================================
// INLINE PREVIEW — fetch columns + rows from actual source
// ============================================================================

interface PreviewResult {
  columns: { name: string; type: string; isPrimaryKey?: boolean }[];
  rows: Record<string, any>[];
  totalRows: number;
  nextCursor?: string;
  error?: string;
}

async function previewTableInline(
  service: string,
  credentials: Record<string, any>,
  tableName: string,
  schemaName: string,
  limit: number,
  offset: number = 0,
  cursor: string | null = null
): Promise<PreviewResult> {
  try {
    switch (service) {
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

        try {
          const colQuery = await client.query(`
            SELECT column_name, data_type, is_nullable
            FROM information_schema.columns
            WHERE table_schema = $1 AND table_name = $2
            ORDER BY ordinal_position
          `, [schemaName, tableName]);

          const pkQuery = await client.query(`
            SELECT kcu.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            WHERE tc.constraint_type = 'PRIMARY KEY'
              AND tc.table_schema = $1 AND tc.table_name = $2
          `, [schemaName, tableName]);
          const pkSet = new Set(pkQuery.rows.map((r: any) => r.column_name));

          const columns = colQuery.rows.map((c: any) => ({
            name: c.column_name,
            type: c.data_type.toUpperCase(),
            isPrimaryKey: pkSet.has(c.column_name),
          }));

          // Estimated count from pg_class.reltuples (zero scan cost).
          // Falls back to -1 (unknown) if the table is missing from catalog
          // — UI should treat negative as "unknown / very large".
          const countQuery = await client.query(
            `SELECT reltuples::bigint AS cnt
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $1 AND c.relname = $2`,
            [schemaName, tableName]
          );
          const totalRows = parseInt(countQuery.rows[0]?.cnt) ?? -1;

          const rowsQuery = await client.query(
            `SELECT * FROM "${schemaName}"."${tableName}" LIMIT $1 OFFSET $2`,
            [limit, offset]
          );
          const rows = rowsQuery.rows.map(safeRow);

          return { columns, rows, totalRows };
        } finally {
          client.release();
          await pool.end();
        }
      }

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

        try {
          const [colRows] = await conn.execute(`
            SELECT COLUMN_NAME, DATA_TYPE, COLUMN_KEY
            FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
            ORDER BY ORDINAL_POSITION
          `, [credentials.database, tableName]);

          const columns = (colRows as any[]).map(c => ({
            name: c.COLUMN_NAME,
            type: c.DATA_TYPE.toUpperCase(),
            isPrimaryKey: c.COLUMN_KEY === 'PRI',
          }));

          // Estimated count from information_schema (zero scan cost).
          // InnoDB stats can drift but are good enough for UI hints.
          const [countRows] = await conn.execute(
            `SELECT TABLE_ROWS AS cnt FROM information_schema.TABLES
             WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
            [credentials.database, tableName]
          );
          const totalRows = Number((countRows as any[])[0]?.cnt ?? -1);

          const [dataRows] = await conn.execute(
            `SELECT * FROM \`${tableName}\` LIMIT ? OFFSET ?`,
            [limit, offset]
          );
          const rows = (dataRows as any[]).map(safeRow);

          return { columns, rows, totalRows };
        } finally {
          await conn.end();
        }
      }

      case 'sqlserver': {
        const mssql = await import('mssql');
        const config = {
          server: credentials.host || credentials.server,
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

        try {
          const colResult = await pool.request()
            .input('tableName', tableName)
            .input('tableSchema', schemaName)
            .query(`
              SELECT COLUMN_NAME, DATA_TYPE
              FROM INFORMATION_SCHEMA.COLUMNS
              WHERE TABLE_NAME = @tableName AND TABLE_SCHEMA = @tableSchema
              ORDER BY ORDINAL_POSITION
            `);

          const pkResult = await pool.request()
            .input('tableName', tableName)
            .input('tableSchema', schemaName)
            .query(`
              SELECT kcu.COLUMN_NAME
              FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
              JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
                ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
              WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
                AND tc.TABLE_NAME = @tableName AND tc.TABLE_SCHEMA = @tableSchema
            `);
          const pkSet = new Set(pkResult.recordset.map((r: any) => r.COLUMN_NAME));

          const columns = colResult.recordset.map((c: any) => ({
            name: c.COLUMN_NAME,
            type: c.DATA_TYPE.toUpperCase(),
            isPrimaryKey: pkSet.has(c.COLUMN_NAME),
          }));

          // Estimated count from sys.dm_db_partition_stats (zero scan cost).
          const countResult = await pool.request()
            .input('tableName', tableName)
            .input('tableSchema', schemaName)
            .query(`
              SELECT SUM(p.rows) AS cnt
              FROM sys.partitions p
              JOIN sys.tables t ON t.object_id = p.object_id
              JOIN sys.schemas s ON s.schema_id = t.schema_id
              WHERE p.index_id IN (0,1)
                AND t.name = @tableName AND s.name = @tableSchema
            `);
          const totalRows = Number(countResult.recordset[0]?.cnt ?? -1);

          const rowsResult = await pool.request()
            .input('limit', limit)
            .input('offset', offset)
            .query(`SELECT * FROM [${schemaName}].[${tableName}] ORDER BY (SELECT NULL) OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`);
          const rows = rowsResult.recordset.map(safeRow);

          return { columns, rows, totalRows };
        } finally {
          await pool.close();
        }
      }

      case 'oracle': {
        const oracledb = await import('oracledb');
        try { oracledb.default.initOracleClient?.(); } catch { /* thin mode */ }
        oracledb.default.outFormat = oracledb.default.OUT_FORMAT_OBJECT;
        oracledb.default.autoCommit = true;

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

        const conn = await oracledb.default.getConnection({
          user: credentials.user,
          password: credentials.password,
          connectionString: connStr,
        });

        try {
          const owner = schemaName || credentials.user.toUpperCase();

          const colResult = await conn.execute(`
            SELECT COLUMN_NAME, DATA_TYPE
            FROM ALL_TAB_COLUMNS
            WHERE OWNER = :owner AND TABLE_NAME = :tableName
            ORDER BY COLUMN_ID
          `, { owner, tableName: tableName.toUpperCase() });

          const pkResult = await conn.execute(`
            SELECT cc.COLUMN_NAME
            FROM ALL_CONSTRAINTS c
            JOIN ALL_CONS_COLUMNS cc
              ON cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME AND cc.OWNER = c.OWNER
            WHERE c.CONSTRAINT_TYPE = 'P'
              AND c.OWNER = :owner AND c.TABLE_NAME = :tableName
          `, { owner, tableName: tableName.toUpperCase() });
          const pkSet = new Set(((pkResult.rows || []) as any[]).map(r => r.COLUMN_NAME));

          const columns = ((colResult.rows || []) as any[]).map(c => ({
            name: c.COLUMN_NAME,
            type: c.DATA_TYPE,
            isPrimaryKey: pkSet.has(c.COLUMN_NAME),
          }));

          // Estimated count from ALL_TABLES.NUM_ROWS (zero scan cost,
          // populated by DBMS_STATS — accurate enough for UI hints).
          const countResult = await conn.execute(
            `SELECT NUM_ROWS AS CNT FROM ALL_TABLES
             WHERE OWNER = :owner AND TABLE_NAME = :tableName`,
            { owner, tableName: tableName.toUpperCase() }
          );
          const totalRows = Number(((countResult.rows as any[])?.[0])?.CNT ?? -1);

          const rowsResult = await conn.execute(
            `SELECT * FROM "${owner}"."${tableName.toUpperCase()}" OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
            { offset, limit }
          );
          const rows = ((rowsResult.rows || []) as any[]).map(safeRow);

          return { columns, rows, totalRows };
        } finally {
          await conn.close();
        }
      }

      case 'dynamodb': {
        const { DynamoDBClient, ScanCommand, DescribeTableCommand } =
          await import('@aws-sdk/client-dynamodb') as typeof import('@aws-sdk/client-dynamodb');
        const { unmarshall } = await import('@aws-sdk/util-dynamodb') as typeof import('@aws-sdk/util-dynamodb');

        const client = new DynamoDBClient({
          region: credentials.region,
          credentials: {
            accessKeyId: credentials.accessKeyId,
            secretAccessKey: credentials.secretAccessKey,
            sessionToken: credentials.sessionToken,
          },
          ...(credentials.endpoint ? { endpoint: credentials.endpoint } : {}),
        });

        try {
          const desc = await client.send(new DescribeTableCommand({ TableName: tableName }));
          const totalRows = desc.Table?.ItemCount || 0;

          // DynamoDB Scan has no OFFSET. Forward navigation uses
          // ExclusiveStartKey (opaque cursor). The client passes the
          // previous page's `nextCursor` here as a base64-encoded JSON
          // string of the LastEvaluatedKey.
          let exclusiveStartKey: Record<string, any> | undefined;
          if (cursor) {
            try {
              exclusiveStartKey = JSON.parse(Buffer.from(cursor, 'base64').toString('utf8'));
            } catch {
              return { columns: [], rows: [], totalRows: 0, error: 'Invalid cursor' };
            }
          }

          const scan = await client.send(new ScanCommand({
            TableName: tableName,
            Limit: limit,
            ExclusiveStartKey: exclusiveStartKey,
          }));
          const rows = (scan.Items || []).map(item => safeRow(unmarshall(item)));

          const columnSet = new Map<string, string>();
          for (const row of rows) {
            for (const [key, val] of Object.entries(row)) {
              if (!columnSet.has(key)) columnSet.set(key, inferType(val));
            }
          }
          const columns = Array.from(columnSet.entries()).map(([name, type]) => ({ name, type }));

          const nextCursor = scan.LastEvaluatedKey
            ? Buffer.from(JSON.stringify(scan.LastEvaluatedKey)).toString('base64')
            : undefined;

          return { columns, rows, totalRows, nextCursor };
        } finally {
          client.destroy();
        }
      }

      // ================================================================
      // 🆕 MICROSOFT EXCEL — preview workbook sheet via Graph API
      // ================================================================
      case 'excel': {
        const token = await getGraphToken(credentials);
        if (!token) return { columns: [], rows: [], totalRows: 0, error: 'Failed to obtain Graph API token' };

        try {
          // tableName = "{workbookId}:{sheetName}" or just sheetName
          const [workbookId, sheetName] = tableName.includes(':')
            ? tableName.split(':', 2)
            : [credentials.workbookId, tableName];

          if (!workbookId || !sheetName) {
            return { columns: [], rows: [], totalRows: 0, error: 'workbookId and sheetName required (format: workbookId:sheetName)' };
          }

          // Get used range
          const rangeUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${workbookId}/workbook/worksheets('${encodeURIComponent(sheetName)}')/usedRange`;
          const res = await fetch(rangeUrl, {
            headers: { 'Authorization': `Bearer ${token}` },
          });

          if (!res.ok) {
            const err = await res.text().catch(() => '');
            return { columns: [], rows: [], totalRows: 0, error: `Graph API ${res.status}: ${err.substring(0, 200)}` };
          }

          const range = await res.json();
          const values: any[][] = range.values || [];

          if (values.length === 0) {
            return { columns: [], rows: [], totalRows: 0 };
          }

          // First row = headers
          const headers = values[0].map((h: any, i: number) => String(h || `Column${i + 1}`));
          const columns = headers.map((name: string) => ({ name, type: 'STRING' }));

          const dataRows = values.slice(1 + offset, 1 + offset + limit);
          const rows = dataRows.map((row: any[]) => {
            const obj: Record<string, any> = {};
            headers.forEach((h: string, i: number) => {
              obj[h] = row[i] ?? null;
            });
            return obj;
          });

          return { columns, rows, totalRows: values.length - 1 };
        } catch (err: any) {
          return { columns: [], rows: [], totalRows: 0, error: err.message };
        }
      }

      // ================================================================
      // 🆕 AZURE — preview CosmosDB container documents
      // ================================================================
      case 'azure': {
        const { account, key, database: dbName } = credentials;

        if (!account || !key || !dbName) {
          return { columns: [], rows: [], totalRows: 0, error: 'account, key, and database required for CosmosDB preview' };
        }

        try {
          // Use REST API to query documents from a container (tableName = container name)
          const cosmosUrl = `https://${account}.documents.azure.com/dbs/${dbName}/colls/${tableName}/docs`;
          const dateStr = new Date().toUTCString();

          // Generate CosmosDB auth token
          const authToken = generateCosmosAuthToken('get', 'docs', `dbs/${dbName}/colls/${tableName}`, dateStr, key);

          // CosmosDB paginates via the `x-ms-continuation` header. The
          // preview UI passes the previous page's token back as `cursor`
          // and we forward it here. The token is opaque and URL-safe so
          // no extra encoding is needed.
          const headers: Record<string, string> = {
            'Authorization': authToken,
            'x-ms-version': '2018-12-31',
            'x-ms-date': dateStr,
            'x-ms-max-item-count': String(limit),
            'Content-Type': 'application/json',
          };
          if (cursor) headers['x-ms-continuation'] = cursor;

          const res = await fetch(cosmosUrl, {
            method: 'GET',
            headers,
          });

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            return { columns: [], rows: [], totalRows: 0, error: `CosmosDB ${res.status}: ${errText.substring(0, 200)}` };
          }

          const nextCursor = res.headers.get('x-ms-continuation') || undefined;
          const data = await res.json();
          const documents: any[] = data.Documents || [];
          const totalRows = data._count || documents.length;

          // Infer columns from documents
          const columnSet = new Map<string, string>();
          for (const doc of documents) {
            for (const [k, v] of Object.entries(doc)) {
              if (!k.startsWith('_') && !columnSet.has(k)) {
                columnSet.set(k, inferType(v));
              }
            }
          }
          const columns = Array.from(columnSet.entries()).map(([name, type]) => ({ name, type }));

          // Clean rows (remove system properties)
          const rows = documents.map(doc => {
            const clean: Record<string, any> = {};
            for (const [k, v] of Object.entries(doc)) {
              if (!k.startsWith('_')) clean[k] = v;
            }
            return safeRow(clean);
          });

          return { columns, rows, totalRows, nextCursor };
        } catch (err: any) {
          return { columns: [], rows: [], totalRows: 0, error: err.message };
        }
      }

      // ================================================================
      // HUBSPOT — v5.0: Delegated to the HubSpotAdapter
      //
      // The adapter's fetchRows() reuses the streamRows generator under
      // the hood for a single batch — for CRM resources it hits the
      // /crm/v3/objects/{type} endpoint with the configured properties
      // and `after` cursor pagination, for simple_list resources it
      // does a one-shot fetch, for email_events it uses offset cursor.
      //
      // Each row is already flattened by flattenCRMRow so columns are
      // first-class fields (no `data->>'properties'->>'email'` paths).
      // ================================================================
      case 'hubspot': {
        try {
          const { HubSpotAdapter } = await import('@/lib/workers/adapters/cloud/hubspot-adapter');
          const adapter = new HubSpotAdapter();
          try {
            await adapter.connect(credentials as any);

            // HubSpot CRM uses an opaque `after` cursor. The preview UI
            // forwards the previous page's nextCursor as `cursor` here.
            const result = await adapter.previewPage({
              tableName,
              limit: Math.min(limit, 100),
              after: cursor,
            });

            // Infer columns from the rows we fetched. HubSpot's column
            // set is sparse (not every row has every property), so we
            // union across all rows to get a complete view.
            const columnSet = new Map<string, string>();
            for (const row of result.rows) {
              for (const [k, v] of Object.entries(row)) {
                if (!columnSet.has(k) || columnSet.get(k) === 'STRING') {
                  columnSet.set(k, inferType(v));
                }
              }
            }
            const columns = Array.from(columnSet.entries()).map(([name, type]) => ({ name, type }));

            return {
              columns,
              rows: result.rows.map(safeRow),
              // HubSpot doesn't expose a true total for list endpoints —
              // fall back to the rows we have, but the cursor (nextAfter)
              // is what actually drives pagination in the UI.
              totalRows: result.total ?? result.rows.length,
              nextCursor: result.nextAfter ?? undefined,
            };
          } finally {
            await adapter.disconnect();
          }
        } catch (err: any) {
          return { columns: [], rows: [], totalRows: 0, error: err.message };
        }
      }

      // ================================================================
      // APACHE HBASE — scan a bounded page via the REST gateway scanner
      //
      // HBase has no fixed table schema (qualifiers are per-row), so we surface
      // the destination "columns" the export can map onto by scanning a few rows:
      // a synthetic "rowkey" column plus every "family:qualifier" cell we see.
      // key/column/value are base64 in the REST JSON representation.
      // ================================================================
      case 'hbase': {
        const { baseUrl, headers } = hbaseRestTarget(credentials);
        const path = tableName.includes(':')
          ? tableName
          : (schemaName && !['default', 'public'].includes(schemaName.toLowerCase()) ? `${schemaName}:${tableName}` : tableName);
        let scannerUrl = '';
        try {
          const createRes = await fetch(`${baseUrl}/${encodeURI(path)}/scanner`, {
            method: 'PUT',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ batch: Math.min(limit, 100) }),
          });
          if (createRes.status === 404) return { columns: [], rows: [], totalRows: 0, error: `HBase table "${path}" not found` };
          if (!createRes.ok) return { columns: [], rows: [], totalRows: 0, error: `HBase REST ${createRes.status}` };
          const loc = createRes.headers.get('Location') || createRes.headers.get('location') || '';
          if (!loc) return { columns: [], rows: [], totalRows: 0, error: 'HBase scanner did not return a Location header' };
          // Always go back through our own baseUrl (the Location host may be an
          // internal/proxied region node we can't reach directly).
          let scPath = loc;
          try { scPath = new URL(loc).pathname; } catch { /* already a relative path */ }
          scannerUrl = `${baseUrl}${scPath.startsWith('/') ? '' : '/'}${scPath}`;

          const getRes = await fetch(scannerUrl, { headers });
          // 204 No Content = scanner exhausted (empty table) → no rows.
          const data = getRes.status === 204 ? {} : await getRes.json().catch(() => ({} as any));
          const hbaseRows: any[] = Array.isArray((data as any)?.Row) ? (data as any).Row : [];

          const columnSet = new Set<string>(['rowkey']);
          const rows: Record<string, any>[] = [];
          for (const r of hbaseRows) {
            const obj: Record<string, any> = { rowkey: Buffer.from(String(r?.key || ''), 'base64').toString('utf8') };
            for (const cell of (Array.isArray(r?.Cell) ? r.Cell : [])) {
              const col = Buffer.from(String(cell?.column || ''), 'base64').toString('utf8'); // "family:qualifier"
              if (!col) continue;
              obj[col] = Buffer.from(String(cell?.['$'] ?? ''), 'base64').toString('utf8');
              columnSet.add(col);
            }
            rows.push(obj);
          }
          const columns = Array.from(columnSet).map((name) => ({ name, type: 'STRING', isPrimaryKey: name === 'rowkey' }));
          return { columns, rows: rows.map(safeRow), totalRows: rows.length };
        } catch (err: any) {
          return { columns: [], rows: [], totalRows: 0, error: err?.message ?? String(err) };
        } finally {
          if (scannerUrl) { try { await fetch(scannerUrl, { method: 'DELETE', headers }); } catch { /* best-effort cleanup */ } }
        }
      }

      default:
        return { columns: [], rows: [], totalRows: 0, error: `Preview not supported for ${service}` };
    }
  } catch (error: any) {
    console.error(`[Preview API] Error for ${service}.${tableName}:`, error.message);
    return { columns: [], rows: [], totalRows: 0, error: error.message };
  }
}

function inferType(value: any): string {
  if (value === null || value === undefined) return 'STRING';
  if (typeof value === 'number') return Number.isInteger(value) ? 'INTEGER' : 'NUMERIC';
  if (typeof value === 'boolean') return 'BOOLEAN';
  if (value instanceof Date) return 'TIMESTAMP';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return 'TIMESTAMP';
  return 'STRING';
}

// ============================================================================
// MICROSOFT GRAPH TOKEN HELPER
// ============================================================================

async function getGraphToken(credentials: Record<string, any>): Promise<string | null> {
  // Direct access token
  if (credentials.accessToken) return credentials.accessToken;

  // Client credentials flow
  const { clientId, clientSecret, tenantId = 'common' } = credentials;
  if (!clientId || !clientSecret) return null;

  try {
    const tokenUrl = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    });

    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data.access_token || null;
  } catch {
    return null;
  }
}

// ============================================================================
// COSMOS DB AUTH TOKEN HELPER
// ============================================================================

function generateCosmosAuthToken(
  verb: string, resourceType: string, resourceLink: string,
  dateStr: string, masterKey: string
): string {
  const text = `${verb}\n${resourceType}\n${resourceLink}\n${dateStr.toLowerCase()}\n\n`;
  const body = Buffer.from(text, 'utf8');
  const keyBuf = Buffer.from(masterKey, 'base64');
  const hmac = crypto.createHmac('sha256', keyBuf);
  hmac.update(body);
  const signature = hmac.digest('base64');
  return encodeURIComponent(`type=master&ver=1.0&sig=${signature}`);
}

// ============================================================================
// HBASE REST GATEWAY (Stargate) — base URL + auth headers from the credential
// (mirrors the connect/test probe; reused by discovery + preview).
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
// OAUTH SERVICE PREVIEWS — fetch content from live API
// ============================================================================

// No OAuth services currently support live content preview

// ============================================================================
// GET — Live preview from remote source (databases + OAuth + cloud APIs)
// ============================================================================

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { service } = await params;
  const credentialId = request.nextUrl.searchParams.get('credentialId');
  const tableName = request.nextUrl.searchParams.get('table');
  const schemaName = request.nextUrl.searchParams.get('schema') || 'public';
  const limit = Math.min(parseInt(request.nextUrl.searchParams.get('limit') || '100'), 500);
  const offset = Math.max(parseInt(request.nextUrl.searchParams.get('offset') || '0'), 0);
  const cursor = request.nextUrl.searchParams.get('cursor');

  // ── Credential services (databases + excel + azure): use user_credentials ──
  if (!credentialId || !tableName) {
    return NextResponse.json(
      { error: 'credentialId and table are required' },
      { status: 400 }
    );
  }

  const { data: credential, error } = await supabaseAdmin
    .from('user_credentials')
    .select('id, encrypted_data')
    .eq('id', credentialId)
    
    .eq('service_type', service)
    .single();

  if (error || !credential) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  let credentials: Record<string, any>;
  try {
    credentials = decryptCredentials(credential.encrypted_data);
  } catch (err: any) {
    return NextResponse.json({ error: 'Failed to decrypt credentials' }, { status: 500 });
  }

  const result = await previewTableInline(service, credentials, tableName, schemaName, limit, offset, cursor);

  if (result.error) {
    return NextResponse.json({
      previewType: 'table', columns: [], rows: [], totalRows: 0, error: result.error,
    }, { status: 200 });
  }

  // Mirror the sync's PK resolution (base-polling-worker.columnsToSchema):
  // introspected PK wins; otherwise stamp the heuristic pick so the preview
  // matches what the dataset will show post-sync. No-op when a column already
  // carries isPrimaryKey, or when no candidate emerges.
  const previewColumns = ensurePrimaryKey(result.columns);

  return NextResponse.json({
    previewType: 'table',
    columns: previewColumns,
    rows: result.rows,
    totalRows: result.totalRows,
    nextCursor: result.nextCursor,
    table: tableName,
    schema: schemaName,
  });
}