// app/api/integrations/orquestador/airtable/createRecord/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getAirtableCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

const AIRTABLE_API = 'https://api.airtable.com/v0';

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });

    const { baseId, tableId, fields, typecast } = await req.json();
    if (!baseId || !tableId || !fields) return NextResponse.json({ success: false, error: 'baseId, tableId and fields required' }, { status: 400 });

    const credentials = await getAirtableCredentials(userId, 'access_token');
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const records = Array.isArray(fields) ? fields.map(f => ({ fields: f })) : [{ fields }];

    const response = await fetch(`${AIRTABLE_API}/${baseId}/${tableId}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records, typecast: typecast ?? true }),
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.records, message: `Created ${data.records.length} record(s)` });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}