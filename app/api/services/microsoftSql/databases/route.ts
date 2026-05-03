// ═══════════════════════════════════════════════════════════════════
// GET /api/services/microsoftSql/databases?credentialId=...
//
// Query params:
//   · credentialId — required
//
// Returns la lista de user databases (database_id > 4) accesibles via
// la credencial. Filtra system DBs (master/tempdb/model/msdb) que no
// tienen datos de negocio.
//
// Used por el wizard locator picker como root del chain (Step 1 de 3).
//
// Sort: alfabético asc (predecible para UI).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listDatabases } from '@/lib/services/microsoftSql/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'microsoftsql');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const databases = await listDatabases(loaded.credentials);
    return NextResponse.json({ success: true, databases });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
