// ═══════════════════════════════════════════════════════════════════
// GET /api/services/mysql/databases?credentialId=...
//
// Query params:
//   · credentialId — required
//
// Returns la lista de user databases (schemas) accesibles via la
// credencial. Filtra system DBs (mysql/information_schema/
// performance_schema/sys) que no tienen datos de negocio.
//
// Used por el wizard locator picker como root del chain (Step 1 de 2).
//
// Sort: alfabético asc (predecible para UI).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listDatabases } from '@/lib/services/mysql/schema';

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

  const loaded = await loadServiceCredentials(credentialId, 'mysql');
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
