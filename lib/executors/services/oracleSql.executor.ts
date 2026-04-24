// lib/executors/services/oracleSql.executor.ts
// ============================================================================
// Oracle SQL Executor — queries, CRUD, upsert, stored procedures
// Requires: npm install oracledb
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const oracleSqlExecutor: ServiceExecutor = {
  name: 'Oracle SQL',

  supportedOperations: [
    ':executeQuery', ':select', ':insert', ':update', ':delete', ':upsert', ':callProcedure',
  ],

  supportedContracts: ['governed', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    ':executeQuery':  'inbound',
    ':select':        'inbound',
    ':insert':        'outbound',
    ':update':        'outbound',
    ':delete':        'outbound',
    ':upsert':        'outbound',
    ':callProcedure': 'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    switch (operation) {
      case 'executeQuery':   return await executeQuery(parameters, credentials);
      case 'select':         return await selectRows(parameters, credentials);
      case 'insert':         return await insertRows(parameters, credentials);
      case 'update':         return await updateRows(parameters, credentials);
      case 'delete':         return await deleteRows(parameters, credentials);
      case 'upsert':         return await upsertRows(parameters, credentials);
      case 'callProcedure':  return await callProcedure(parameters, credentials);
      default:
        return { success: false, error: `Oracle: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const conn = await getConnection(credentials);
      await conn.execute('SELECT 1 FROM DUAL');
      await conn.close();
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `Oracle connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

async function getConnection(creds: ResolvedCredentials): Promise<any> {
  const oracledb = await import('oracledb');

  const config: any = {
    user: creds.user || creds.username || '',
    password: creds.password || '',
  };

  if (creds.connectionString) {
    config.connectString = creds.connectionString;
  } else {
    const host = creds.host || 'localhost';
    const port = creds.port || 1521;
    const sid = creds.database || creds.sid || '';
    config.connectString = `${host}:${port}/${sid}`;
  }

  return oracledb.default.getConnection(config);
}

function qualifiedTable(params: Record<string, any>): string {
  const schema = params.schema;
  const table = params.table;
  return schema ? `${schema}.${table}` : table;
}

function parseData(params: Record<string, any>): Record<string, any> {
  const raw = params.data;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw;
}

function parseBindParams(params: Record<string, any>): Record<string, any> {
  const raw = params.bindParams;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw;
}

function buildWhereClause(params: Record<string, any>): { clause: string; binds: Record<string, any> } {
  const conditions = params.where?.conditions || [];
  if (conditions.length === 0) return { clause: '', binds: {} };

  const parts: string[] = [];
  const binds: Record<string, any> = {};
  let i = 0;

  for (const cond of conditions) {
    const col = cond.column;
    const op = cond.operator;

    if (op === 'IS NULL' || op === 'IS NOT NULL') {
      parts.push(`${col} ${op}`);
    } else if (op === 'IN') {
      const values = cond.value.split(',').map((v: string) => v.trim());
      const placeholders = values.map((_: any, j: number) => {
        const key = `w${i}_${j}`;
        binds[key] = values[j];
        return `:${key}`;
      });
      parts.push(`${col} IN (${placeholders.join(', ')})`);
    } else {
      const key = `w${i}`;
      binds[key] = cond.value;
      parts.push(`${col} ${op} :${key}`);
    }
    i++;
  }

  return { clause: `WHERE ${parts.join(' AND ')}`, binds };
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function executeQuery(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  try {
    const conn = await getConnection(creds);
    const binds = parseBindParams(params);
    const options = params.options || {};

    const result = await conn.execute(params.query, binds, {
      outFormat: 2, // oracledb.OUT_FORMAT_OBJECT
      autoCommit: options.autoCommit !== false,
    });

    await conn.close();

    return {
      success: true,
      data: result.rows || [],
      meta: { rowsAffected: result.rowsAffected, metaData: result.metaData },
    };
  } catch (error: any) {
    return { success: false, error: `Oracle query failed: ${error.message}` };
  }
}

async function selectRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  try {
    const conn = await getConnection(creds);
    const options = params.options || {};
    const columns = params.columns || '*';
    const { clause, binds } = buildWhereClause(params);

    let sql = `SELECT ${columns} FROM ${qualifiedTable(params)} ${clause}`;
    if (options.orderBy) sql += ` ORDER BY ${options.orderBy}`;
    if (options.limit) sql += ` FETCH FIRST ${options.limit} ROWS ONLY`;

    const result = await conn.execute(sql, binds, { outFormat: 2 });
    await conn.close();

    return { success: true, data: result.rows || [], meta: { returned: result.rows?.length } };
  } catch (error: any) {
    return { success: false, error: `Oracle select failed: ${error.message}` };
  }
}

async function insertRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  try {
    const conn = await getConnection(creds);
    const data = parseData(params);
    const options = params.options || {};
    const columns = Object.keys(data);

    if (columns.length === 0) {
      await conn.close();
      return { success: false, error: 'No data provided for insert' };
    }

    const placeholders = columns.map(c => `:${c}`);
    const sql = `INSERT INTO ${qualifiedTable(params)} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`;

    const result = await conn.execute(sql, data, { autoCommit: options.autoCommit !== false });
    await conn.close();

    return { success: true, data: { inserted: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle insert failed: ${error.message}` };
  }
}

async function updateRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  try {
    const conn = await getConnection(creds);
    const data = parseData(params);
    const options = params.options || {};
    const { clause, binds: whereBinds } = buildWhereClause(params);

    if (!clause) {
      await conn.close();
      return { success: false, error: 'WHERE conditions are required for update' };
    }

    const setClauses = Object.keys(data).map(c => `${c} = :set_${c}`);
    const setBinds: Record<string, any> = {};
    for (const [k, v] of Object.entries(data)) {
      setBinds[`set_${k}`] = v;
    }

    const sql = `UPDATE ${qualifiedTable(params)} SET ${setClauses.join(', ')} ${clause}`;
    const allBinds = { ...setBinds, ...whereBinds };

    const result = await conn.execute(sql, allBinds, { autoCommit: options.autoCommit !== false });
    await conn.close();

    return { success: true, data: { updated: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle update failed: ${error.message}` };
  }
}

async function deleteRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  try {
    const conn = await getConnection(creds);
    const options = params.options || {};
    const { clause, binds } = buildWhereClause(params);

    if (!clause) {
      await conn.close();
      return { success: false, error: 'WHERE conditions are required for delete' };
    }

    const sql = `DELETE FROM ${qualifiedTable(params)} ${clause}`;
    const result = await conn.execute(sql, binds, { autoCommit: options.autoCommit !== false });
    await conn.close();

    return { success: true, data: { deleted: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle delete failed: ${error.message}` };
  }
}

async function upsertRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.table || !params.matchColumns) return { success: false, error: 'table and matchColumns are required' };

  try {
    const conn = await getConnection(creds);
    const data = parseData(params);
    const options = params.options || {};
    const matchCols = params.matchColumns.split(',').map((c: string) => c.trim());
    const allCols = Object.keys(data);
    const updateCols = allCols.filter(c => !matchCols.includes(c));

    const onClause = matchCols.map((c: string) => `t.${c} = s.${c}`).join(' AND ');
    const srcCols = allCols.map(c => `:${c} AS ${c}`).join(', ');
    const updateSet = updateCols.map(c => `t.${c} = s.${c}`).join(', ');
    const insertCols = allCols.join(', ');
    const insertVals = allCols.map(c => `s.${c}`).join(', ');

    const sql = `MERGE INTO ${qualifiedTable(params)} t
      USING (SELECT ${srcCols} FROM DUAL) s
      ON (${onClause})
      ${updateCols.length > 0 ? `WHEN MATCHED THEN UPDATE SET ${updateSet}` : ''}
      WHEN NOT MATCHED THEN INSERT (${insertCols}) VALUES (${insertVals})`;

    const result = await conn.execute(sql, data, { autoCommit: options.autoCommit !== false });
    await conn.close();

    return { success: true, data: { rowsAffected: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle upsert failed: ${error.message}` };
  }
}

async function callProcedure(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.procedureName) return { success: false, error: 'procedureName is required' };

  try {
    const conn = await getConnection(creds);
    const options = params.options || {};

    let args: Record<string, any> = {};
    if (params.args) {
      args = typeof params.args === 'string' ? JSON.parse(params.args) : params.args;
    }

    const schema = params.procedureSchema;
    const procName = schema ? `${schema}.${params.procedureName}` : params.procedureName;
    const argKeys = Object.keys(args);
    const placeholders = argKeys.map(k => `:${k}`).join(', ');

    const sql = `BEGIN ${procName}(${placeholders}); END;`;
    const result = await conn.execute(sql, args, { autoCommit: options.autoCommit !== false });
    await conn.close();

    return { success: true, data: { executed: true, outBinds: result.outBinds } };
  } catch (error: any) {
    return { success: false, error: `Oracle procedure call failed: ${error.message}` };
  }
}
