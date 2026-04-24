// lib/executors/services/postgres.executor.ts
// ============================================================================
// PostgreSQL Executor — queries, CRUD, upsert
// Requires: npm install pg
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const postgresExecutor: ServiceExecutor = {
  name: 'Postgres',

  supportedOperations: [
    ':executeQuery', ':select', ':insert', ':update', ':delete', ':upsert',
  ],

  supportedContracts: ['governed', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    ':executeQuery': 'inbound',
    ':select':       'inbound',
    ':insert':       'outbound',
    ':update':       'outbound',
    ':delete':       'outbound',
    ':upsert':       'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    switch (operation) {
      case 'executeQuery': return await executeQuery(parameters, credentials);
      case 'select':       return await selectRows(parameters, credentials);
      case 'insert':       return await insertRows(parameters, credentials);
      case 'update':       return await updateRows(parameters, credentials);
      case 'delete':       return await deleteRows(parameters, credentials);
      case 'upsert':       return await upsertRows(parameters, credentials);
      default:
        return { success: false, error: `Postgres: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const client = await getClient(credentials);
      await client.query('SELECT 1');
      await client.end();
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `Postgres connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

async function getClient(creds: ResolvedCredentials): Promise<any> {
  const { Client } = await import('pg');

  const config: any = {
    host: creds.host || 'localhost',
    port: parseInt(creds.port as string) || 5432,
    database: creds.database || '',
    user: creds.user || creds.username || '',
    password: creds.password || '',
  };

  if (creds.ssl) {
    config.ssl = { rejectUnauthorized: creds.rejectUnauthorized !== false };
  }

  const options = creds.options || {};
  if (options.connectionTimeout) config.connectionTimeoutMillis = options.connectionTimeout * 1000;

  const client = new Client(config);
  await client.connect();
  return client;
}

function escapeId(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function qualifiedTable(params: Record<string, any>): string {
  const schema = params.schema || 'public';
  return `${escapeId(schema)}.${escapeId(params.table)}`;
}

function buildWhereClause(params: Record<string, any>): { clause: string; values: any[] } {
  const conditions = params.where?.values || [];
  if (conditions.length === 0) return { clause: '', values: [] };

  const parts: string[] = [];
  const values: any[] = [];
  let paramIdx = 1;

  for (const cond of conditions) {
    const col = escapeId(cond.column);
    const op = cond.operator;

    if (op === 'IS NULL' || op === 'IS NOT NULL') {
      parts.push(`${col} ${op}`);
    } else if (op === 'IN') {
      const inValues = cond.value.split(',').map((v: string) => v.trim());
      const placeholders = inValues.map((_: any) => `$${paramIdx++}`);
      values.push(...inValues);
      parts.push(`${col} IN (${placeholders.join(', ')})`);
    } else {
      values.push(cond.value);
      parts.push(`${col} ${op} $${paramIdx++}`);
    }
  }

  return { clause: `WHERE ${parts.join(' AND ')}`, values };
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function executeQuery(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  try {
    const client = await getClient(creds);

    let queryParams: any[] | undefined;
    const options = params.options || {};
    if (options.queryParams) {
      try {
        queryParams = JSON.parse(`[${options.queryParams}]`);
      } catch {
        queryParams = options.queryParams.split(',').map((p: string) => p.trim());
      }
    }

    const result = await client.query(params.query, queryParams);
    await client.end();

    return {
      success: true,
      data: result.rows || [],
      meta: { rowCount: result.rowCount, command: result.command },
    };
  } catch (error: any) {
    return { success: false, error: `Postgres query failed: ${error.message}` };
  }
}

async function selectRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  try {
    const client = await getClient(creds);
    const columns = params.selectColumns || '*';
    const { clause, values } = buildWhereClause(params);

    let sql = `SELECT ${columns} FROM ${qualifiedTable(params)} ${clause}`;

    // Sort
    const sorts = params.sort?.values || [];
    if (sorts.length > 0) {
      const orderParts = sorts.map((s: any) => `${escapeId(s.column)} ${s.direction || 'ASC'}`);
      sql += ` ORDER BY ${orderParts.join(', ')}`;
    }

    if (!params.returnAll) {
      sql += ` LIMIT ${params.limit || 50}`;
    }

    const result = await client.query(sql, values);
    await client.end();

    return { success: true, data: result.rows, meta: { returned: result.rowCount } };
  } catch (error: any) {
    return { success: false, error: `Postgres select failed: ${error.message}` };
  }
}

async function insertRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table || !params.insertColumns) return { success: false, error: 'table and insertColumns are required' };

  try {
    const client = await getClient(creds);
    const columns = params.insertColumns.split(',').map((c: string) => c.trim());
    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalInserted = 0;

    for (const row of rows) {
      const values = columns.map((col: string) => row[col]);
      const placeholders = columns.map((_: any, i: number) => `$${i + 1}`);
      const sql = `INSERT INTO ${qualifiedTable(params)} (${columns.map(escapeId).join(', ')}) VALUES (${placeholders.join(', ')})`;
      const result = await client.query(sql, values);
      totalInserted += result.rowCount || 0;
    }

    await client.end();
    return { success: true, data: { inserted: totalInserted } };
  } catch (error: any) {
    return { success: false, error: `Postgres insert failed: ${error.message}` };
  }
}

async function updateRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table || !params.updateColumns) return { success: false, error: 'table and updateColumns are required' };

  try {
    const client = await getClient(creds);
    const columns = params.updateColumns.split(',').map((c: string) => c.trim());
    const { clause, values: whereValues } = buildWhereClause(params);

    if (!clause) {
      await client.end();
      return { success: false, error: 'WHERE conditions are required for update' };
    }

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalUpdated = 0;

    for (const row of rows) {
      const setValues = columns.map((col: string) => row[col]);
      const paramOffset = setValues.length;
      const setClauses = columns.map((col: string, i: number) => `${escapeId(col)} = $${i + 1}`);

      // Re-index where values
      const reIndexedWhere = clause.replace(/\$(\d+)/g, (_: string, n: string) => `$${parseInt(n) + paramOffset}`);

      const sql = `UPDATE ${qualifiedTable(params)} SET ${setClauses.join(', ')} ${reIndexedWhere}`;
      const result = await client.query(sql, [...setValues, ...whereValues]);
      totalUpdated += result.rowCount || 0;
    }

    await client.end();
    return { success: true, data: { updated: totalUpdated } };
  } catch (error: any) {
    return { success: false, error: `Postgres update failed: ${error.message}` };
  }
}

async function deleteRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  try {
    const client = await getClient(creds);
    const { clause, values } = buildWhereClause(params);

    if (!clause) {
      await client.end();
      return { success: false, error: 'WHERE conditions are required for delete' };
    }

    const sql = `DELETE FROM ${qualifiedTable(params)} ${clause}`;
    const result = await client.query(sql, values);
    await client.end();

    return { success: true, data: { deleted: result.rowCount || 0 } };
  } catch (error: any) {
    return { success: false, error: `Postgres delete failed: ${error.message}` };
  }
}

async function upsertRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table || !params.insertColumns || !params.conflictColumn) {
    return { success: false, error: 'table, insertColumns, and conflictColumn are required' };
  }

  try {
    const client = await getClient(creds);
    const columns = params.insertColumns.split(',').map((c: string) => c.trim());
    const conflictCol = params.conflictColumn.trim();
    const updateCols = columns.filter((c: string) => c !== conflictCol);

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalAffected = 0;

    for (const row of rows) {
      const values = columns.map((col: string) => row[col]);
      const placeholders = columns.map((_: any, i: number) => `$${i + 1}`);
      const onConflict = updateCols.length > 0
        ? `ON CONFLICT (${escapeId(conflictCol)}) DO UPDATE SET ${updateCols.map((c: string) => `${escapeId(c)} = EXCLUDED.${escapeId(c)}`).join(', ')}`
        : `ON CONFLICT (${escapeId(conflictCol)}) DO NOTHING`;

      const sql = `INSERT INTO ${qualifiedTable(params)} (${columns.map(escapeId).join(', ')}) VALUES (${placeholders.join(', ')}) ${onConflict}`;
      const result = await client.query(sql, values);
      totalAffected += result.rowCount || 0;
    }

    await client.end();
    return { success: true, data: { affected: totalAffected } };
  } catch (error: any) {
    return { success: false, error: `Postgres upsert failed: ${error.message}` };
  }
}
