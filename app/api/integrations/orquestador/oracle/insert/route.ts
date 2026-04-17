// app/api/integrations/orquestador/oracle/insert/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { schema, table, data, returning } = await req.json();
    if (!schema || !table || !data) return NextResponse.json({ success: false, error: 'schema, table and data required' }, { status: 400 });

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const rows = Array.isArray(data) ? data : [data];
    if (rows.length === 0) return NextResponse.json({ success: false, error: 'data cannot be empty' }, { status: 400 });

    const columns = Object.keys(rows[0]);
    const columnList = columns.map(c => `"${c}"`).join(', ');
    const valueList = columns.map((_, i) => `:${i}`).join(', ');
    
    let sql = `INSERT INTO "${schema}"."${table}" (${columnList}) VALUES (${valueList})`;
    
    if (returning && returning.length > 0) {
      sql += ` RETURNING ${returning.map((c: string) => `"${c}"`).join(', ')} INTO ${returning.map((_: string, i: number) => `:ret${i}`).join(', ')}`;
    }

    return NextResponse.json({
      success: true,
      data: { 
        sql, 
        rowCount: rows.length,
        sampleParams: rows[0],
        config: { user: credentials!.user, connectionString: credentials!.connectionString },
      },
      message: `INSERT query prepared for ${rows.length} row(s)`,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
