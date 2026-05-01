// ═══════════════════════════════════════════════════════════════════
// GET /api/services/airtable/tables?credentialId=...&baseId=...
//
// Returns the tables within a given Airtable base.  Used by the
// action modal's table-locator dropdown (depends on `base` being set).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listTables } from '@/lib/services/airtable/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  const baseId       = req.nextUrl.searchParams.get('baseId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!baseId) {
    return NextResponse.json(
      { success: false, error: 'baseId query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'airtable');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const tables = await listTables(loaded.credentials, baseId);
    return NextResponse.json({ success: true, tables });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
