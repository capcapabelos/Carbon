// app/api/integrations/orquestador/airtable/deleteRecord/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getAirtableCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const AIRTABLE_API = 'https://api.airtable.com/v0';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { baseId, tableId, recordId, recordIds } = await req.json();
    if (!baseId || !tableId) return NextResponse.json({ success: false, error: 'baseId and tableId required' }, { status: 400 });

    const ids = recordIds || (recordId ? [recordId] : []);
    if (ids.length === 0) return NextResponse.json({ success: false, error: 'recordId or recordIds required' }, { status: 400 });

    const credentials = await getAirtableCredentials(userId, 'access_token');
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`${AIRTABLE_API}/${baseId}/${tableId}`);
    ids.forEach((id: string) => url.searchParams.append('records[]', id));

    const response = await fetch(url.toString(), {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}` },
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.records, message: `Deleted ${data.records.length} record(s)` });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
