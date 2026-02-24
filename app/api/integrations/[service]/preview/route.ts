// app/api/integrations/[service]/preview/route.ts
/**
 * Live Source Preview API
 * 
 * v2.0: +excel (Microsoft Graph workbook sheets), +azure (CosmosDB collections)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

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
  columns: { name: string; type: string }[];
  rows: Record<string, any>[];
  totalRows: number;
  error?: string;
}

async function previewTableInline(
  service: string,
  credentials: Record<string, any>,
  tableName: string,
  schemaName: string,
  limit: number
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

          const columns = colQuery.rows.map((c: any) => ({
            name: c.column_name,
            type: c.data_type.toUpperCase(),
          }));

          const countQuery = await client.query(
            `SELECT COUNT(*) AS cnt FROM "${schemaName}"."${tableName}"`
          );
          const totalRows = parseInt(countQuery.rows[0]?.cnt) || 0;

          const rowsQuery = await client.query(
            `SELECT * FROM "${schemaName}"."${tableName}" LIMIT $1`,
            [limit]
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
            SELECT COLUMN_NAME, DATA_TYPE
            FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
            ORDER BY ORDINAL_POSITION
          `, [credentials.database, tableName]);

          const columns = (colRows as any[]).map(c => ({
            name: c.COLUMN_NAME,
            type: c.DATA_TYPE.toUpperCase(),
          }));

          const [countRows] = await conn.execute(
            `SELECT COUNT(*) AS cnt FROM \`${tableName}\``
          );
          const totalRows = (countRows as any[])[0]?.cnt || 0;

          const [dataRows] = await conn.execute(
            `SELECT * FROM \`${tableName}\` LIMIT ?`,
            [limit]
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

          const columns = colResult.recordset.map((c: any) => ({
            name: c.COLUMN_NAME,
            type: c.DATA_TYPE.toUpperCase(),
          }));

          const countResult = await pool.request().query(
            `SELECT COUNT(*) AS cnt FROM [${schemaName}].[${tableName}]`
          );
          const totalRows = countResult.recordset[0]?.cnt || 0;

          const rowsResult = await pool.request()
            .input('limit', limit)
            .query(`SELECT TOP (@limit) * FROM [${schemaName}].[${tableName}]`);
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

          const columns = ((colResult.rows || []) as any[]).map(c => ({
            name: c.COLUMN_NAME,
            type: c.DATA_TYPE,
          }));

          const countResult = await conn.execute(
            `SELECT COUNT(*) AS CNT FROM "${owner}"."${tableName.toUpperCase()}"`
          );
          const totalRows = ((countResult.rows as any[])?.[0])?.CNT || 0;

          const rowsResult = await conn.execute(
            `SELECT * FROM "${owner}"."${tableName.toUpperCase()}" FETCH FIRST :limit ROWS ONLY`,
            { limit }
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

          const scan = await client.send(new ScanCommand({ TableName: tableName, Limit: limit }));
          const rows = (scan.Items || []).map(item => safeRow(unmarshall(item)));

          const columnSet = new Map<string, string>();
          for (const row of rows) {
            for (const [key, val] of Object.entries(row)) {
              if (!columnSet.has(key)) columnSet.set(key, inferType(val));
            }
          }
          const columns = Array.from(columnSet.entries()).map(([name, type]) => ({ name, type }));

          return { columns, rows, totalRows };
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

          const dataRows = values.slice(1, 1 + limit);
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

          const res = await fetch(cosmosUrl, {
            method: 'GET',
            headers: {
              'Authorization': authToken,
              'x-ms-version': '2018-12-31',
              'x-ms-date': dateStr,
              'x-ms-max-item-count': String(limit),
              'Content-Type': 'application/json',
            },
          });

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            return { columns: [], rows: [], totalRows: 0, error: `CosmosDB ${res.status}: ${errText.substring(0, 200)}` };
          }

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

          return { columns, rows, totalRows };
        } catch (err: any) {
          return { columns: [], rows: [], totalRows: 0, error: err.message };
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
// OAUTH SERVICE PREVIEWS — fetch content from live API
// ============================================================================

const OAUTH_SERVICES = new Set(['notion', 'box', 'drive', 'gmail', 'slack']);

interface ContentPreviewResult {
  previewType: 'content';
  title: string;
  content: string;
  metadata: Record<string, any>;
  error?: string;
}

async function previewNotionPage(
  accessToken: string, pageId: string,
  workspaceId?: string, workspaceName?: string,
): Promise<ContentPreviewResult> {
  try {
    const { NotionAdapter } = await import('@/lib/workers/adapters/cloud/notion-adapter');
    const adapter = new NotionAdapter();
    await adapter.connect({ accessToken, workspaceId, workspaceName });
    const extracted = await adapter.extractPageContent(pageId);
    adapter.disconnect();

    return {
      previewType: 'content',
      title: extracted.title || 'Untitled',
      content: extracted.content || '',
      metadata: {
        wordCount: extracted.wordCount || 0,
        lastEditedAt: extracted.metadata?.lastEditedAt,
        url: extracted.metadata?.url,
        blockCount: extracted.blockCount || 0,
        subPages: extracted.subPages?.length || 0,
        pageId: extracted.pageId,
      },
    };
  } catch (err: any) {
    return { previewType: 'content', title: 'Error', content: '', metadata: {}, error: err.message };
  }
}

async function previewBoxFile(userId: string, fileId: string, fileType: string): Promise<ContentPreviewResult> {
  try {
    const resp = await fetch(
      `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/api/integrations/box/folders?userId=${userId}&fileId=${fileId}`,
    );
    if (!resp.ok) throw new Error('Failed to fetch Box file info');
    const data = await resp.json();

    return {
      previewType: 'content',
      title: data.name || 'File',
      content: data.description || '',
      metadata: {
        size: data.size, modifiedAt: data.modified_at,
        createdAt: data.created_at, type: data.type,
        extension: data.name?.split('.').pop(),
      },
    };
  } catch (err: any) {
    return { previewType: 'content', title: 'Error', content: '', metadata: {}, error: err.message };
  }
}

// ============================================================================
// GET — Live preview from remote source (databases + OAuth + cloud APIs)
// ============================================================================

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const { service } = await params;
  const credentialId = request.nextUrl.searchParams.get('credentialId');
  const userId = request.nextUrl.searchParams.get('userId');
  const tableName = request.nextUrl.searchParams.get('table');
  const resourceId = request.nextUrl.searchParams.get('resourceId');
  const resourceType = request.nextUrl.searchParams.get('resourceType') || 'table';
  const schemaName = request.nextUrl.searchParams.get('schema') || 'public';
  const limit = Math.min(parseInt(request.nextUrl.searchParams.get('limit') || '100'), 500);

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  // ── OAuth services: use api_connections ──
  if (OAUTH_SERVICES.has(service)) {
    const itemId = resourceId || tableName;
    if (!itemId) {
      return NextResponse.json({ error: 'resourceId or table required' }, { status: 400 });
    }

    if (service === 'notion') {
      const { data: conn, error } = await supabaseAdmin
        .from('api_connections')
        .select('access_token, workspace_id, workspace_name')
        .eq('user_id', userId)
        .eq('service_type', 'notion')
        .eq('connection_status', 'connected')
        .single();

      if (error || !conn?.access_token) {
        return NextResponse.json({ error: 'Notion not connected' }, { status: 401 });
      }

      const result = await previewNotionPage(conn.access_token, itemId, conn.workspace_id, conn.workspace_name);
      return NextResponse.json(result);
    }

    if (service === 'box') {
      const result = await previewBoxFile(userId, itemId, resourceType);
      return NextResponse.json(result);
    }

    return NextResponse.json({
      previewType: 'content',
      title: tableName || 'Resource',
      content: '',
      metadata: { note: 'Live preview not yet available for this source type.' },
    });
  }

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
    .eq('user_id', userId)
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

  const result = await previewTableInline(service, credentials, tableName, schemaName, limit);

  if (result.error) {
    return NextResponse.json({
      previewType: 'table', columns: [], rows: [], totalRows: 0, error: result.error,
    }, { status: 200 });
  }

  return NextResponse.json({
    previewType: 'table',
    columns: result.columns,
    rows: result.rows,
    totalRows: result.totalRows,
    table: tableName,
    schema: schemaName,
  });
}