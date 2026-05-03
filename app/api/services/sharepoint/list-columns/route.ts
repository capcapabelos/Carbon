// ═══════════════════════════════════════════════════════════════════
// GET /api/services/sharepoint/list-columns
//   ?credentialId=...&siteId=...&listId=...&includeSystemColumns=1
//
// Returns el schema completo de una SharePoint List: list metadata +
// columns con tipos nativos resueltos (text, number, choice, lookup,
// personOrGroup, calculated, etc. — 11 tipos).
//
// El schema layer hace 2 round-trips (list metadata + columns). Este
// endpoint los wrappea y devuelve el shape consolidado — el UI adapter
// Fase 15.5 lo consume para poblar dropdowns + native type config con
// types pre-detected.
//
// Default filtra system/read-only columns (ContentType, Modified,
// Editor, etc.); opt-in via `includeSystemColumns=1`. El response shape
// es `SharePointListSchema`.
//
// Used por el wizard locator chain como step terminal (después de
// list picker).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getListSchema, type GetListSchemaOptions } from '@/lib/services/sharepoint/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const siteId       = sp.get('siteId');
  const listId       = sp.get('listId');

  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!siteId) {
    return NextResponse.json(
      { success: false, error: 'siteId query param is required' },
      { status: 400 },
    );
  }
  if (!listId) {
    return NextResponse.json(
      { success: false, error: 'listId query param is required' },
      { status: 400 },
    );
  }

  const opts: GetListSchemaOptions = {};
  const includeSystemRaw = sp.get('includeSystemColumns');
  if (includeSystemRaw === '1' || includeSystemRaw === 'true') {
    opts.includeSystemColumns = true;
  }

  const loaded = await loadServiceCredentials(credentialId, 'microsoftsharepoint');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const schema = await getListSchema(loaded.credentials, siteId, listId, opts);
    return NextResponse.json({ success: true, schema });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
