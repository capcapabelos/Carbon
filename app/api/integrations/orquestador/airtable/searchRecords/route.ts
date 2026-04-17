// app/api/integrations/orquestador/airtable/searchRecords/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getAirtableCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const AIRTABLE_API = 'https://api.airtable.com/v0';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { baseId, tableId, formula, maxRecords, view } = await req.json();
    if (!baseId || !tableId || !formula) return NextResponse.json({ success: false, error: 'baseId, tableId and formula required' }, { status: 400 });

    const credentials = await getAirtableCredentials(userId, 'access_token');
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`${AIRTABLE_API}/${baseId}/${tableId}`);
    url.searchParams.set('filterByFormula', formula);
    if (maxRecords) url.searchParams.set('maxRecords', String(maxRecords));
    if (view) url.searchParams.set('view', view);

    const response = await fetch(url.toString(), { headers: { 'Authorization': `Bearer ${credentials!.accessToken}` } });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.records, count: data.records.length });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
