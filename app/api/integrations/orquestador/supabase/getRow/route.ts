// app/api/integrations/orquestador/supabase/getRow/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
function buildFilterQuery(filters: Array<{ column: string; operator: string; value: any }>): string {
  return filters
    .map(f => `${f.column}=${f.operator}.${encodeURIComponent(f.value)}`)
    .join('&');
}

export async function POST(req: NextRequest) {
  markDeprecated('getRow');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { table, filters, select = '*', schema = 'public' } = body;

    if (!table || !filters || filters.length === 0) {
      return NextResponse.json(
        { success: false, error: 'table and filters are required' },
        { status: 400 }
      );
    }

    const credentials = await getUserCredentials(userId, 'supabase', 'serviceRole');
    const validation = validateCredentials(credentials, ['host', 'serviceRole']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Supabase credentials not configured' },
        { status: 401 }
      );
    }

    const host = credentials?.host?.replace(/\/$/, '') ?? '';
    const headers: Record<string, string> = {
      'apikey': credentials!.serviceRole,
      'Authorization': `Bearer ${credentials!.serviceRole}`,
      'Accept': 'application/vnd.pgrst.object+json', // Return single object
    };

    if (schema !== 'public') {
      headers['Accept-Profile'] = schema;
    }

    const filterQuery = buildFilterQuery(filters);
    const url = `${host}/rest/v1/${table}?select=${encodeURIComponent(select)}&${filterQuery}&limit=1`;

    const response = await fetch(url, { method: 'GET', headers });
    
    if (response.status === 406) {
      // No rows found
      return NextResponse.json(
        { success: true, data: null, message: 'No matching row found' },
        { headers: DEPRECATION_HEADERS },
      );
    }

    const result = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: result.message || 'Supabase API error' },
        { status: response.status, headers: DEPRECATION_HEADERS },
      );
    }

    return NextResponse.json(
      { success: true, data: result },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Supabase getRow] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
