// app/api/integrations/orquestador/oracle/upsert/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { schema, table, data, keys } = await req.json();
    
    // Validar parámetros requeridos
    if (!schema || !table || !data || !keys) {
      return NextResponse.json(
        { success: false, error: 'schema, table, data and keys required' },
        { status: 400 }
      );
    }

    if (!Array.isArray(keys) || keys.length === 0) {
      return NextResponse.json(
        { success: false, error: 'keys must be a non-empty array of column names' },
        { status: 400 }
      );
    }

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: `Missing credentials: ${validation.missing.join(', ')}` },
        { status: 401 }
      );
    }

    const bindParams: Record<string, any> = {};
    let paramIndex = 0;

    // Columnas y valores para el source
    const allColumns = Object.keys(data);
    const sourceColumns: string[] = [];
    const sourceValues: string[] = [];

    for (const [key, value] of Object.entries(data)) {
      const paramName = `p${paramIndex++}`;
      sourceColumns.push(`"${key}"`);
      sourceValues.push(`:${paramName} AS "${key}"`);
      bindParams[paramName] = value;
    }

    // ON clause (match keys)
    const onClauses = keys.map((key: string) => `t."${key}" = s."${key}"`);

    // UPDATE SET clause (exclude keys from update)
    const updateColumns = allColumns.filter((col) => !keys.includes(col));
    const setClauses = updateColumns.map((col) => `t."${col}" = s."${col}"`);

    // INSERT clause
    const insertColumns = allColumns.map((col) => `"${col}"`);
    const insertValues = allColumns.map((col) => `s."${col}"`);

    // Build MERGE statement
    const sql = `
MERGE INTO "${schema}"."${table}" t
USING (SELECT ${sourceValues.join(', ')} FROM DUAL) s
ON (${onClauses.join(' AND ')})
WHEN MATCHED THEN
  UPDATE SET ${setClauses.length > 0 ? setClauses.join(', ') : '"' + keys[0] + '" = s."' + keys[0] + '"'}
WHEN NOT MATCHED THEN
  INSERT (${insertColumns.join(', ')})
  VALUES (${insertValues.join(', ')})
    `.trim();

    return NextResponse.json({
      success: true,
      data: {
        sql,
        params: bindParams,
        config: {
          user: credentials!.user,
          connectionString: credentials!.connectionString,
        },
      },
      message: 'UPSERT (MERGE) query prepared',
    });
  } catch (error: any) {
    console.error('[Oracle Upsert] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
