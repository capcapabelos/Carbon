// app/api/integrations/orquestador/oracle/callProcedure/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { schema, procedure, args } = await req.json();
    if (!procedure) return NextResponse.json({ success: false, error: 'procedure name required' }, { status: 400 });

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const procName = schema ? `"${schema}"."${procedure}"` : `"${procedure}"`;
    const argNames = args ? Object.keys(args) : [];
    const argList = argNames.map(a => `:${a}`).join(', ');

    const sql = `BEGIN ${procName}(${argList}); END;`;

    return NextResponse.json({
      success: true,
      data: { sql, params: args || {}, config: { user: credentials!.user, connectionString: credentials!.connectionString } },
      message: 'Procedure call prepared',
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
