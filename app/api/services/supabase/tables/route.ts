// ═══════════════════════════════════════════════════════════════════
// GET /api/services/supabase/tables?credentialId=...&schema=public
//
// Query params:
//   · credentialId — required
//   · schema       — required (default 'public')
//
// Returns la lista de tables (BASE TABLE + VIEW) del schema. Single
// round-trip via PostgREST OpenAPI 2.0 spec. Filters /rpc/* (stored
// procedures) y root path.
//
// Used por el wizard locator picker como child del schema dropdown.
//
// Sort: alfabético asc (predecible para UI).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listTables } from '@/lib/services/supabase/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const schema       = sp.get('schema') ?? 'public';

  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!schema) {
    return NextResponse.json(
      { success: false, error: 'schema query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'supabase');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const tables = await listTables(loaded.credentials, schema);
    return NextResponse.json({ success: true, tables });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
