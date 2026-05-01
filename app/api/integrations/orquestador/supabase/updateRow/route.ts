// app/api/integrations/orquestador/supabase/updateRow/route.ts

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
  markDeprecated('updateRow');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { table, filters, data, schema = 'public' } = body;

    if (!table || !filters || filters.length === 0 || !data) {
      return NextResponse.json(
        { success: false, error: 'table, filters, and data are required' },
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
      'Content-Type': 'application/json',
      'Prefer': 'return=representation',
    };

    if (schema !== 'public') {
      headers['Accept-Profile'] = schema;
      headers['Content-Profile'] = schema;
    }

    const filterQuery = buildFilterQuery(filters);
    const url = `${host}/rest/v1/${table}?${filterQuery}`;

    const response = await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(data),
    });

    const result = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: result.message || 'Supabase API error' },
        { status: response.status }
      );
    }

    return NextResponse.json(
      { success: true, data: result, updatedCount: Array.isArray(result) ? result.length : 1 },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Supabase updateRow] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
