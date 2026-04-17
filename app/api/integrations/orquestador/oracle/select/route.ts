// app/api/integrations/orquestador/oracle/select/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { schema, table, columns, where, orderBy, limit } = await req.json();
    if (!schema || !table) return NextResponse.json({ success: false, error: 'schema and table required' }, { status: 400 });

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const columnList = columns?.join(', ') || '*';
    let sql = `SELECT ${columnList} FROM "${schema}"."${table}"`;
    const bindParams: Record<string, any> = {};

    if (where && Object.keys(where).length > 0) {
      const whereClauses: string[] = [];
      let paramIndex = 0;
      for (const [key, value] of Object.entries(where)) {
        const paramName = `p${paramIndex++}`;
        whereClauses.push(`"${key}" = :${paramName}`);
        bindParams[paramName] = value;
      }
      sql += ` WHERE ${whereClauses.join(' AND ')}`;
    }

    if (orderBy) sql += ` ORDER BY ${orderBy}`;
    if (limit) sql += ` FETCH FIRST ${limit} ROWS ONLY`;

    return NextResponse.json({
      success: true,
      data: {
        sql,
        params: bindParams,
        config: { user: credentials!.user, connectionString: credentials!.connectionString },
      },
      message: 'SELECT query prepared',
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
