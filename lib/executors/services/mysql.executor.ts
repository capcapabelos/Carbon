// lib/executors/services/mysql.executor.ts
// ============================================================================
// MySQL Executor — queries, inserts, updates, deletes, selects via mysql2
// Requires: npm install mysql2
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const mysqlExecutor: ServiceExecutor = {
  name: 'MySQL',

  supportedOperations: [
    ':executeQuery',
    ':insert',
    ':update',
    ':delete',
    ':select',
  ],

  supportedContracts: ['governed', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    ':executeQuery': 'inbound',
    ':select':       'inbound',
    ':insert':       'outbound',
    ':update':       'outbound',
    ':delete':       'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    switch (operation) {
      case 'executeQuery': return await executeQuery(parameters, credentials);
      case 'insert':       return await insertRows(parameters, credentials);
      case 'update':       return await updateRows(parameters, credentials);
      case 'delete':       return await deleteRows(parameters, credentials);
      case 'select':       return await selectRows(parameters, credentials);
      default:
        return { success: false, error: `MySQL: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const conn = await getConnection(credentials);
      await conn.execute('SELECT 1');
      await conn.end();
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `MySQL connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

async function getConnection(creds: ResolvedCredentials): Promise<any> {
  const mysql = await import('mysql2/promise');

  return mysql.createConnection({
    host: creds.host || creds.server || 'localhost',
    port: parseInt(creds.port as string) || 3306,
    database: creds.database || '',
    user: creds.user || creds.username || '',
    password: creds.password || '',
    ssl: creds.ssl ? { rejectUnauthorized: creds.rejectUnauthorized !== false } : undefined,
    connectTimeout: parseInt(creds.connectTimeout as string) || 10000,
  });
}

function escapeId(name: string): string {
  return `\`${name.replace(/`/g, '``')}\``;
}

function escapeValue(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  return `'${String(val).replace(/'/g, "\\'")}'`;
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function executeQuery(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  try {
    const conn = await getConnection(creds);

    let queryParams: any[] | undefined;
    if (params.queryParameters) {
      try {
        queryParams = JSON.parse(`[${params.queryParameters}]`);
      } catch {
        queryParams = params.queryParameters.split(',').map((p: string) => p.trim());
      }
    }

    const [rows, fields] = await conn.execute(params.query, queryParams);
    await conn.end();

    return {
      success: true,
      data: Array.isArray(rows) ? rows : [rows],
      meta: { affectedRows: (rows as any).affectedRows, changedRows: (rows as any).changedRows },
    };
  } catch (error: any) {
    return { success: false, error: `MySQL query failed: ${error.message}` };
  }
}

async function insertRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  try {
    const conn = await getConnection(creds);
    const columns = params.columns.split(',').map((c: string) => c.trim());
    const options = params.options || {};

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalInserted = 0;

    for (const row of rows) {
      // Handle defineBelow mode
      let rowData: Record<string, any> = row;
      if (params.dataMode === 'defineBelow' && params.valuesToSend?.values) {
        rowData = {};
        for (const v of params.valuesToSend.values) {
          rowData[v.column] = v.value;
        }
      }

      const values = columns.map((col: string) => escapeValue(rowData[col]));
      const ignore = options.ignore ? 'IGNORE ' : '';
      const priority = options.priority ? `${options.priority} ` : '';

      const sql = `INSERT ${priority}${ignore}INTO ${escapeId(params.table)} (${columns.map(escapeId).join(', ')}) VALUES (${values.join(', ')})`;
      const [result] = await conn.execute(sql);
      totalInserted += (result as any).affectedRows || 0;
    }

    await conn.end();
    return { success: true, data: { inserted: totalInserted } };
  } catch (error: any) {
    return { success: false, error: `MySQL insert failed: ${error.message}` };
  }
}

async function updateRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.updateKey) return { success: false, error: 'updateKey is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  try {
    const conn = await getConnection(creds);
    const columns = params.columns.split(',').map((c: string) => c.trim());

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalUpdated = 0;

    for (const row of rows) {
      let rowData: Record<string, any> = row;
      if (params.dataMode === 'defineBelow' && params.valuesToSend?.values) {
        rowData = {};
        for (const v of params.valuesToSend.values) {
          rowData[v.column] = v.value;
        }
      }

      const keyValue = rowData[params.updateKey];
      if (keyValue === undefined) continue;

      const setClauses = columns
        .filter((col: string) => col !== params.updateKey && rowData[col] !== undefined)
        .map((col: string) => `${escapeId(col)} = ${escapeValue(rowData[col])}`);

      if (setClauses.length === 0) continue;

      const sql = `UPDATE ${escapeId(params.table)} SET ${setClauses.join(', ')} WHERE ${escapeId(params.updateKey)} = ${escapeValue(keyValue)}`;
      const [result] = await conn.execute(sql);
      totalUpdated += (result as any).affectedRows || 0;
    }

    await conn.end();
    return { success: true, data: { updated: totalUpdated } };
  } catch (error: any) {
    return { success: false, error: `MySQL update failed: ${error.message}` };
  }
}

async function deleteRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.deleteKey) return { success: false, error: 'deleteKey is required' };
  if (params.deleteValue === undefined) return { success: false, error: 'deleteValue is required' };

  try {
    const conn = await getConnection(creds);
    const sql = `DELETE FROM ${escapeId(params.table)} WHERE ${escapeId(params.deleteKey)} = ${escapeValue(params.deleteValue)}`;
    const [result] = await conn.execute(sql);
    await conn.end();

    return { success: true, data: { deleted: (result as any).affectedRows || 0 } };
  } catch (error: any) {
    return { success: false, error: `MySQL delete failed: ${error.message}` };
  }
}

async function selectRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  try {
    const conn = await getConnection(creds);
    const options = params.options || {};

    const cols = options.columns || '*';
    let sql = `SELECT ${cols} FROM ${escapeId(params.table)}`;

    if (options.where) sql += ` WHERE ${options.where}`;
    if (options.orderBy) sql += ` ORDER BY ${options.orderBy}`;
    if (!params.returnAll) sql += ` LIMIT ${params.limit || 50}`;

    const [rows] = await conn.execute(sql);
    await conn.end();

    return { success: true, data: rows as any[], meta: { returned: (rows as any[]).length } };
  } catch (error: any) {
    return { success: false, error: `MySQL select failed: ${error.message}` };
  }
}
