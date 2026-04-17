// app/api/integrations/orquestador/oracle/delete/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { schema, table, where } = await req.json();
    if (!schema || !table || !where) {
      return NextResponse.json({ success: false, error: 'schema, table and where required' }, { status: 400 });
    }

    if (Object.keys(where).length === 0) {
      return NextResponse.json({ success: false, error: 'where clause cannot be empty (prevents accidental full table delete)' }, { status: 400 });
    }

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const bindParams: Record<string, any> = {};
    const whereClauses: string[] = [];
    let paramIndex = 0;

    for (const [key, value] of Object.entries(where)) {
      const paramName = `p${paramIndex++}`;
      whereClauses.push(`"${key}" = :${paramName}`);
      bindParams[paramName] = value;
    }

    const sql = `DELETE FROM "${schema}"."${table}" WHERE ${whereClauses.join(' AND ')}`;

    return NextResponse.json({
      success: true,
      data: { sql, params: bindParams, config: { user: credentials!.user, connectionString: credentials!.connectionString } },
      message: 'DELETE query prepared',
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
