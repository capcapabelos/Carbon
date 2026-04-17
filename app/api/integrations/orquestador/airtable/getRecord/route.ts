// app/api/integrations/orquestador/airtable/getRecord/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getAirtableCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const AIRTABLE_API = 'https://api.airtable.com/v0';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { baseId, tableId, recordId } = await req.json();
    if (!baseId || !tableId || !recordId) return NextResponse.json({ success: false, error: 'baseId, tableId and recordId required' }, { status: 400 });

    const credentials = await getAirtableCredentials(userId, 'access_token');
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const response = await fetch(`${AIRTABLE_API}/${baseId}/${tableId}/${recordId}`, {
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}` },
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Not found' }, { status: response.status });

    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
