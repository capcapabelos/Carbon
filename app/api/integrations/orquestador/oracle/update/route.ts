// app/api/integrations/orquestador/oracle/update/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { schema, table, data, where } = await req.json();
    if (!schema || !table || !data || !where) {
      return NextResponse.json({ success: false, error: 'schema, table, data and where required' }, { status: 400 });
    }

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const bindParams: Record<string, any> = {};
    let paramIndex = 0;

    // SET clause
    const setClauses: string[] = [];
    for (const [key, value] of Object.entries(data)) {
      const paramName = `set${paramIndex++}`;
      setClauses.push(`"${key}" = :${paramName}`);
      bindParams[paramName] = value;
    }

    // WHERE clause
    const whereClauses: string[] = [];
    for (const [key, value] of Object.entries(where)) {
      const paramName = `where${paramIndex++}`;
      whereClauses.push(`"${key}" = :${paramName}`);
      bindParams[paramName] = value;
    }

    const sql = `UPDATE "${schema}"."${table}" SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`;

    return NextResponse.json({
      success: true,
      data: { sql, params: bindParams, config: { user: credentials!.user, connectionString: credentials!.connectionString } },
      message: 'UPDATE query prepared',
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
