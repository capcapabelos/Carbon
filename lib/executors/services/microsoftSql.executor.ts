// lib/executors/services/microsoftSql.executor.ts
// ============================================================================
// Microsoft SQL Server Executor — queries, inserts, updates, deletes via mssql
// Requires: npm install mssql
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const microsoftSqlExecutor: ServiceExecutor = {
  name: 'Microsoft SQL',

  supportedOperations: [
    ':executeQuery',
    ':insert',
    ':update',
    ':delete',
  ],

  supportedContracts: ['governed', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    ':executeQuery': 'inbound',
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
      default:
        return { success: false, error: `Microsoft SQL: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const pool = await getPool(credentials);
      await pool.request().query('SELECT 1 AS test');
      await pool.close();
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `MSSQL connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

async function getPool(creds: ResolvedCredentials): Promise<any> {
  const mssql = await import('mssql');

  const config: any = {
    server: creds.server || creds.host || 'localhost',
    port: parseInt(creds.port as string) || 1433,
    database: creds.database || '',
    user: creds.user || creds.username || '',
    password: creds.password || '',
    options: {
      encrypt: creds.tls !== false && creds.encrypt !== false,
      trustServerCertificate: creds.trustServerCertificate !== false,
    },
    connectionTimeout: parseInt(creds.connectTimeout as string) || 15000,
    requestTimeout: parseInt(creds.requestTimeout as string) || 15000,
  };

  const pool = new mssql.default.ConnectionPool(config);
  await pool.connect();
  return pool;
}

function escapeIdentifier(name: string): string {
  // Bracket-escape SQL Server identifiers
  return `[${name.replace(/\]/g, ']]')}]`;
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function executeQuery(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  try {
    const pool = await getPool(creds);
    const result = await pool.request().query(params.query);
    await pool.close();

    return {
      success: true,
      data: result.recordset || [],
      meta: { rowsAffected: result.rowsAffected?.[0], columns: result.columns },
    };
  } catch (error: any) {
    return { success: false, error: `MSSQL query failed: ${error.message}` };
  }
}

async function insertRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  try {
    const columns = params.columns.split(',').map((c: string) => c.trim());
    const pool = await getPool(creds);

    // Handle single or batch rows
    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalInserted = 0;

    for (const row of rows) {
      const values = columns.map((col: string) => {
        const val = row[col];
        if (val === null || val === undefined) return 'NULL';
        if (typeof val === 'number') return val;
        return `N'${String(val).replace(/'/g, "''")}'`;
      });

      const sql = `INSERT INTO ${escapeIdentifier(params.table)} (${columns.map(escapeIdentifier).join(', ')}) VALUES (${values.join(', ')})`;
      await pool.request().query(sql);
      totalInserted++;
    }

    await pool.close();
    return { success: true, data: { inserted: totalInserted } };
  } catch (error: any) {
    return { success: false, error: `MSSQL insert failed: ${error.message}` };
  }
}

async function updateRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.updateKey) return { success: false, error: 'updateKey is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  try {
    const columns = params.columns.split(',').map((c: string) => c.trim());
    const pool = await getPool(creds);

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalUpdated = 0;

    for (const row of rows) {
      const keyValue = row[params.updateKey];
      if (keyValue === undefined) continue;

      const setClauses = columns
        .filter((col: string) => col !== params.updateKey && row[col] !== undefined)
        .map((col: string) => {
          const val = row[col];
          if (val === null) return `${escapeIdentifier(col)} = NULL`;
          if (typeof val === 'number') return `${escapeIdentifier(col)} = ${val}`;
          return `${escapeIdentifier(col)} = N'${String(val).replace(/'/g, "''")}'`;
        });

      if (setClauses.length === 0) continue;

      const whereVal = typeof keyValue === 'number' ? keyValue : `N'${String(keyValue).replace(/'/g, "''")}'`;
      const sql = `UPDATE ${escapeIdentifier(params.table)} SET ${setClauses.join(', ')} WHERE ${escapeIdentifier(params.updateKey)} = ${whereVal}`;
      const result = await pool.request().query(sql);
      totalUpdated += result.rowsAffected?.[0] || 0;
    }

    await pool.close();
    return { success: true, data: { updated: totalUpdated } };
  } catch (error: any) {
    return { success: false, error: `MSSQL update failed: ${error.message}` };
  }
}

async function deleteRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.deleteKey) return { success: false, error: 'deleteKey is required' };

  try {
    const pool = await getPool(creds);
    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalDeleted = 0;

    for (const row of rows) {
      const keyValue = row[params.deleteKey];
      if (keyValue === undefined) continue;

      const whereVal = typeof keyValue === 'number' ? keyValue : `N'${String(keyValue).replace(/'/g, "''")}'`;
      const sql = `DELETE FROM ${escapeIdentifier(params.table)} WHERE ${escapeIdentifier(params.deleteKey)} = ${whereVal}`;
      const result = await pool.request().query(sql);
      totalDeleted += result.rowsAffected?.[0] || 0;
    }

    await pool.close();
    return { success: true, data: { deleted: totalDeleted } };
  } catch (error: any) {
    return { success: false, error: `MSSQL delete failed: ${error.message}` };
  }
}
