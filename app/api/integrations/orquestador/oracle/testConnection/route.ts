// app/api/integrations/orquestador/oracle/testConnection/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getOracleCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });

    const credentials = await getOracleCredentials(userId);
    const validation = validateCredentials(credentials, ['user', 'password', 'connectionString']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const privilegeNames: Record<number, string> = {
      32768: 'SYSASM', 131072: 'SYSBACKUP', 2: 'SYSDBA', 262144: 'SYSDG',
      524288: 'SYSKM', 4: 'SYSOPER', 8: 'SYSPRELIM', 1048576: 'SYSRAC',
    };

    return NextResponse.json({
      success: true,
      data: {
        sql: 'SELECT 1 FROM DUAL',
        config: {
          user: credentials!.user,
          connectionString: credentials!.connectionString,
          privilege: credentials!.privilege ? privilegeNames[credentials!.privilege] : undefined,
        },
      },
      message: 'Connection test query prepared. Execute with oracledb.',
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}