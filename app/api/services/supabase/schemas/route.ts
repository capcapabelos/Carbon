// ═══════════════════════════════════════════════════════════════════
// GET /api/services/supabase/schemas?credentialId=...
//
// Query params:
//   · credentialId — required
//
// Returns la lista de schemas accesibles via la credencial. Probe-based:
// `public` siempre se asume + `storage` / `graphql_public` cuando
// PostgREST `db-schemas` config los expone.
//
// Used por el wizard locator picker como root del chain (Step 1 de 2).
//
// Sort: 'public' first, resto alfabético asc (predecible para UI).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listSchemas } from '@/lib/services/supabase/schema';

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

  const loaded = await loadServiceCredentials(credentialId, 'supabase');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const schemas = await listSchemas(loaded.credentials);
    return NextResponse.json({ success: true, schemas });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
