// app/api/integrations/orquestador/supabase/getRows/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
function buildFilterQuery(filters: Array<{ column: string; operator: string; value: any }>): string {
  if (!filters || filters.length === 0) return '';
  return filters
    .map(f => `${f.column}=${f.operator}.${encodeURIComponent(f.value)}`)
    .join('&');
}

export async function POST(req: NextRequest) {
  markDeprecated('getRows');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { 
      table, 
      filters, 
      select = '*', 
      order_by, 
      order_direction = 'asc', 
      limit, 
      offset,
      schema = 'public' 
    } = body;

    if (!table) {
      return NextResponse.json({ success: false, error: 'table is required' }, { status: 400 });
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
      'Prefer': 'count=exact',
    };

    if (schema !== 'public') {
      headers['Accept-Profile'] = schema;
    }

    let url = `${host}/rest/v1/${table}?select=${encodeURIComponent(select)}`;
    
    const filterQuery = buildFilterQuery(filters);
    if (filterQuery) url += `&${filterQuery}`;
    if (order_by) url += `&order=${order_by}.${order_direction}`;
    if (limit) url += `&limit=${limit}`;
    if (offset) url += `&offset=${offset}`;

    const response = await fetch(url, { method: 'GET', headers });
    const result = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: result.message || 'Supabase API error' },
        { status: response.status }
      );
    }

    const totalCount = response.headers.get('content-range')?.split('/')[1];

    return NextResponse.json(
      {
        success: true,
        data: result,
        count: result.length,
        totalCount: totalCount ? parseInt(totalCount) : undefined,
      },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Supabase getRows] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
