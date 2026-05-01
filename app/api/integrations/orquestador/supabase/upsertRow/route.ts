// app/api/integrations/orquestador/supabase/upsertRow/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  markDeprecated('upsertRow');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { table, data, on_conflict, schema = 'public' } = body;

    if (!table || !data) {
      return NextResponse.json(
        { success: false, error: 'table and data are required' },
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
    
    // Build prefer header for upsert
    let prefer = 'return=representation,resolution=merge-duplicates';
    
    const headers: Record<string, string> = {
      'apikey': credentials!.serviceRole,
      'Authorization': `Bearer ${credentials!.serviceRole}`,
      'Content-Type': 'application/json',
      'Prefer': prefer,
    };

    if (schema !== 'public') {
      headers['Accept-Profile'] = schema;
      headers['Content-Profile'] = schema;
    }

    let url = `${host}/rest/v1/${table}`;
    if (on_conflict) {
      url += `?on_conflict=${on_conflict}`;
    }

    const response = await fetch(url, {
      method: 'POST',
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
      { success: true, data: Array.isArray(result) ? result[0] : result },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Supabase upsertRow] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
