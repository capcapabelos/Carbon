// app/api/integrations/orquestador/airtable/updateRecord/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getAirtableCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const AIRTABLE_API = 'https://api.airtable.com/v0';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { baseId, tableId, recordId, fields, typecast } = await req.json();
    if (!baseId || !tableId || !recordId || !fields) return NextResponse.json({ success: false, error: 'baseId, tableId, recordId and fields required' }, { status: 400 });

    const credentials = await getAirtableCredentials(userId, 'access_token');
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const response = await fetch(`${AIRTABLE_API}/${baseId}/${tableId}`, {
      method: 'PATCH',
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: [{ id: recordId, fields }], typecast: typecast ?? true }),
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.records[0], message: 'Record updated' });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
