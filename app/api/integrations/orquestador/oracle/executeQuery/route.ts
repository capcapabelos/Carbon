// app/api/integrations/orquestador/oracle/executeQuery/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { sql, bindParams } = await req.json();
    if (!sql) return NextResponse.json({ success: false, error: 'sql required' }, { status: 400 });

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    // Validar SQL básico (prevenir inyección obvia)
    const dangerousPatterns = [/;\s*DROP\s+/i, /;\s*DELETE\s+FROM\s+/i, /;\s*TRUNCATE\s+/i];
    for (const pattern of dangerousPatterns) {
      if (pattern.test(sql)) {
        return NextResponse.json({ 
          success: false, 
          error: 'Potentially dangerous SQL detected. Use parameterized queries.' 
        }, { status: 400 });
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        sql,
        params: bindParams,
        config: {
          user: credentials!.user,
          connectionString: credentials!.connectionString,
          privilege: credentials!.privilege,
        },
      },
      message: 'Query prepared. Execute with oracledb in your environment.',
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
