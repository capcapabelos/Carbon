// app/api/integrations/orquestador/oracle/route.ts
// API Handler para Oracle Database - SQL Operations
// 🔥 v1.0
// NOTA: Oracle requiere oracledb driver y conexión real.
// Este handler prepara queries y configuración para uso con oracledb.

import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/helper/credentials';

// ============================================================================
// TYPES
// ============================================================================

interface OracleConfig {
  user: string;
  password: string;
  connectionString: string;
  privilege?: number;
  poolMin?: number;
  poolMax?: number;
  poolIncrement?: number;
  poolTimeout?: number;
}

interface QueryResult {
  sql: string;
  params?: Record<string, any>;
  config: Partial<OracleConfig>;
}

// ============================================================================
// HELPER: Get Oracle Config
// ============================================================================

async function getOracleConfig(userId: string): Promise<{ 
  config: OracleConfig | null; 
  error?: string 
}> {
  const credentials = await getOracleCredentials(userId);
  
  const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
  if (!validation.valid) {
    return { config: null, error: `Missing credentials: ${validation.missing.join(', ')}` };
  }
  
  const config: OracleConfig = {
    user: credentials!.user,
    password: credentials!.password,
    connectionString: credentials!.connectionString,
    privilege: credentials!.privilege,
    poolMin: credentials!.poolMin ?? 0,
    poolMax: credentials!.poolMax ?? 4,
    poolIncrement: credentials!.poolIncrement ?? 1,
    poolTimeout: credentials!.poolTimeout ?? 60,
  };
  
  return { config };
}

// ============================================================================
// HELPER: Sanitize Config (remove sensitive data)
// ============================================================================

function sanitizeConfig(config: OracleConfig): Partial<OracleConfig> {
  return {
    user: config.user,
    connectionString: config.connectionString,
    privilege: config.privilege,
    poolMin: config.poolMin,
    poolMax: config.poolMax,
  };
}

// ============================================================================
// POST: Main Handler
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
    }

    const body = await req.json();
    const { action, ...params } = body;

    if (!action) {
      return NextResponse.json({ success: false, error: 'Action required' }, { status: 400 });
    }

    const { config, error } = await getOracleConfig(userId);
    if (!config) {
      return NextResponse.json({ success: false, error }, { status: 401 });
    }

    switch (action) {
      case 'executeQuery':
      case 'query':
        return handleQuery(config, params);
      
      case 'select':
        return handleSelect(config, params);
      
      case 'insert':
        return handleInsert(config, params);
      
      case 'update':
        return handleUpdate(config, params);
      
      case 'delete':
        return handleDelete(config, params);
      
      case 'upsert':
        return handleUpsert(config, params);
      
      case 'callProcedure':
        return handleCallProcedure(config, params);
      
      case 'testConnection':
        return handleTestConnection(config);
      
      case 'getConfig':
        return handleGetConfig(config);
      
      default:
        return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 });
    }

  } catch (error: any) {
    console.error('[Oracle Handler] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// ============================================================================
// ACTION HANDLERS
// ============================================================================

async function handleQuery(
  config: OracleConfig,
  params: { 
    sql: string;
    bindParams?: Record<string, any>;
    options?: { autoCommit?: boolean; fetchArraySize?: number };
  }
) {
  if (!params.sql) {
    return NextResponse.json({ success: false, error: 'sql is required' }, { status: 400 });
  }

  // Validar SQL básico (prevenir inyección obvia)
  const dangerousPatterns = [/;\s*DROP\s+/i, /;\s*DELETE\s+FROM\s+/i, /;\s*TRUNCATE\s+/i];
  for (const pattern of dangerousPatterns) {
    if (pattern.test(params.sql)) {
      return NextResponse.json({ 
        success: false, 
        error: 'Potentially dangerous SQL detected. Use parameterized queries.' 
      }, { status: 400 });
    }
  }

  const result: QueryResult = {
    sql: params.sql,
    params: params.bindParams,
    config: sanitizeConfig(config),
  };

  return NextResponse.json({
    success: true,
    data: result,
    message: 'Query prepared. Execute with oracledb in your environment.',
    note: 'Use oracledb.getConnection() with these credentials, then connection.execute(sql, params)',
  });
}

async function handleSelect(
  config: OracleConfig,
  params: {
    schema: string;
    table: string;
    columns?: string[];
    where?: Record<string, any>;
    orderBy?: string;
    limit?: number;
  }
) {
  if (!params.schema || !params.table) {
    return NextResponse.json({ success: false, error: 'schema and table are required' }, { status: 400 });
  }

  const columns = params.columns?.join(', ') || '*';
  let sql = `SELECT ${columns} FROM "${params.schema}"."${params.table}"`;
  const bindParams: Record<string, any> = {};

  if (params.where && Object.keys(params.where).length > 0) {
    const whereClauses: string[] = [];
    let paramIndex = 0;
    for (const [key, value] of Object.entries(params.where)) {
      const paramName = `p${paramIndex++}`;
      whereClauses.push(`"${key}" = :${paramName}`);
      bindParams[paramName] = value;
    }
    sql += ` WHERE ${whereClauses.join(' AND ')}`;
  }

  if (params.orderBy) {
    sql += ` ORDER BY ${params.orderBy}`;
  }

  if (params.limit) {
    sql += ` FETCH FIRST ${params.limit} ROWS ONLY`;
  }

  return NextResponse.json({
    success: true,
    data: { sql, params: bindParams, config: sanitizeConfig(config) },
    message: 'SELECT query prepared',
  });
}

async function handleInsert(
  config: OracleConfig,
  params: {
    schema: string;
    table: string;
    data: Record<string, any> | Record<string, any>[];
    returning?: string[];
  }
) {
  if (!params.schema || !params.table || !params.data) {
    return NextResponse.json({ success: false, error: 'schema, table, and data are required' }, { status: 400 });
  }

  const rows = Array.isArray(params.data) ? params.data : [params.data];
  if (rows.length === 0) {
    return NextResponse.json({ success: false, error: 'data cannot be empty' }, { status: 400 });
  }

  const columns = Object.keys(rows[0]);
  const columnList = columns.map(c => `"${c}"`).join(', ');
  const valueList = columns.map((_, i) => `:${i}`).join(', ');
  
  let sql = `INSERT INTO "${params.schema}"."${params.table}" (${columnList}) VALUES (${valueList})`;
  
  if (params.returning && params.returning.length > 0) {
    sql += ` RETURNING ${params.returning.map(c => `"${c}"`).join(', ')} INTO ${params.returning.map((_, i) => `:ret${i}`).join(', ')}`;
  }

  return NextResponse.json({
    success: true,
    data: { 
      sql, 
      rowCount: rows.length,
      sampleParams: rows[0],
      config: sanitizeConfig(config),
    },
    message: `INSERT query prepared for ${rows.length} row(s)`,
  });
}

async function handleUpdate(
  config: OracleConfig,
  params: {
    schema: string;
    table: string;
    data: Record<string, any>;
    where: Record<string, any>;
  }
) {
  if (!params.schema || !params.table || !params.data || !params.where) {
    return NextResponse.json({ success: false, error: 'schema, table, data, and where are required' }, { status: 400 });
  }

  const bindParams: Record<string, any> = {};
  let paramIndex = 0;

  // SET clause
  const setClauses: string[] = [];
  for (const [key, value] of Object.entries(params.data)) {
    const paramName = `set${paramIndex++}`;
    setClauses.push(`"${key}" = :${paramName}`);
    bindParams[paramName] = value;
  }

  // WHERE clause
  const whereClauses: string[] = [];
  for (const [key, value] of Object.entries(params.where)) {
    const paramName = `where${paramIndex++}`;
    whereClauses.push(`"${key}" = :${paramName}`);
    bindParams[paramName] = value;
  }

  const sql = `UPDATE "${params.schema}"."${params.table}" SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`;

  return NextResponse.json({
    success: true,
    data: { sql, params: bindParams, config: sanitizeConfig(config) },
    message: 'UPDATE query prepared',
  });
}

async function handleDelete(
  config: OracleConfig,
  params: {
    schema: string;
    table: string;
    where: Record<string, any>;
  }
) {
  if (!params.schema || !params.table || !params.where) {
    return NextResponse.json({ success: false, error: 'schema, table, and where are required' }, { status: 400 });
  }

  if (Object.keys(params.where).length === 0) {
    return NextResponse.json({ success: false, error: 'where clause cannot be empty (prevents accidental full table delete)' }, { status: 400 });
  }

  const bindParams: Record<string, any> = {};
  const whereClauses: string[] = [];
  let paramIndex = 0;

  for (const [key, value] of Object.entries(params.where)) {
    const paramName = `p${paramIndex++}`;
    whereClauses.push(`"${key}" = :${paramName}`);
    bindParams[paramName] = value;
  }

  const sql = `DELETE FROM "${params.schema}"."${params.table}" WHERE ${whereClauses.join(' AND ')}`;

  return NextResponse.json({
    success: true,
    data: { sql, params: bindParams, config: sanitizeConfig(config) },
    message: 'DELETE query prepared',
  });
}

async function handleUpsert(
  config: OracleConfig,
  params: {
    schema: string;
    table: string;
    data: Record<string, any>;
    matchColumns: string[];
  }
) {
  if (!params.schema || !params.table || !params.data || !params.matchColumns) {
    return NextResponse.json({ success: false, error: 'schema, table, data, and matchColumns are required' }, { status: 400 });
  }

  const columns = Object.keys(params.data);
  const nonMatchColumns = columns.filter(c => !params.matchColumns.includes(c));

  // Oracle MERGE statement
  const columnList = columns.map(c => `"${c}"`).join(', ');
  const valueList = columns.map(c => `:${c}`).join(', ');
  const matchCondition = params.matchColumns.map(c => `t."${c}" = s."${c}"`).join(' AND ');
  const updateSet = nonMatchColumns.map(c => `t."${c}" = s."${c}"`).join(', ');
  const insertColumns = columns.map(c => `"${c}"`).join(', ');
  const insertValues = columns.map(c => `s."${c}"`).join(', ');

  const sql = `
MERGE INTO "${params.schema}"."${params.table}" t
USING (SELECT ${columns.map(c => `:${c} AS "${c}"`).join(', ')} FROM DUAL) s
ON (${matchCondition})
WHEN MATCHED THEN UPDATE SET ${updateSet}
WHEN NOT MATCHED THEN INSERT (${insertColumns}) VALUES (${insertValues})
  `.trim();

  return NextResponse.json({
    success: true,
    data: { sql, params: params.data, config: sanitizeConfig(config) },
    message: 'MERGE (upsert) query prepared',
  });
}

async function handleCallProcedure(
  config: OracleConfig,
  params: {
    schema?: string;
    procedure: string;
    args?: Record<string, any>;
  }
) {
  if (!params.procedure) {
    return NextResponse.json({ success: false, error: 'procedure name is required' }, { status: 400 });
  }

  const procName = params.schema ? `"${params.schema}"."${params.procedure}"` : `"${params.procedure}"`;
  const argNames = params.args ? Object.keys(params.args) : [];
  const argList = argNames.map(a => `:${a}`).join(', ');

  const sql = `BEGIN ${procName}(${argList}); END;`;

  return NextResponse.json({
    success: true,
    data: { sql, params: params.args || {}, config: sanitizeConfig(config) },
    message: 'Procedure call prepared',
  });
}

async function handleTestConnection(config: OracleConfig) {
  // Genera un SQL simple para probar conexión
  const sql = 'SELECT 1 FROM DUAL';

  return NextResponse.json({
    success: true,
    data: {
      sql,
      config: sanitizeConfig(config),
      connectionString: config.connectionString,
    },
    message: 'Connection test query prepared. Execute with oracledb.',
  });
}

async function handleGetConfig(config: OracleConfig) {
  return NextResponse.json({
    success: true,
    data: sanitizeConfig(config),
    message: 'Oracle configuration retrieved (sensitive data excluded)',
  });
}