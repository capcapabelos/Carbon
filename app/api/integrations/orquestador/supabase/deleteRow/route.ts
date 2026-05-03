// app/api/integrations/orquestador/supabase/deleteRow/route.ts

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
  markDeprecated('deleteRow');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { table, filters, schema = 'public' } = body;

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
      'Prefer': 'return=representation',
    };

    if (schema !== 'public') {
      headers['Accept-Profile'] = schema;
      headers['Content-Profile'] = schema;
    }

    const filterQuery = buildFilterQuery(filters);
    const url = `${host}/rest/v1/${table}?${filterQuery}`;

    const response = await fetch(url, { method: 'DELETE', headers });
    const result = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: result.message || 'Supabase API error' },
        { status: response.status }
      );
    }

    return NextResponse.json(
      { success: true, data: result, deletedCount: Array.isArray(result) ? result.length : 1 },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Supabase deleteRow] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
