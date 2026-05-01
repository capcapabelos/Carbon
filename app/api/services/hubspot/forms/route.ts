// ═══════════════════════════════════════════════════════════════════
// GET /api/services/hubspot/forms?credentialId=...
//
// Returns la lista de forms del portal HubSpot. Used por el form
// resource (form:getSubmissions handshake-driven op) — el wizard
// locator picker permite al user seleccionar el form cuyas submissions
// se sincronizarán al OT.
//
// Excluye archived por default (HubSpot tiene cientos de forms históricos
// archivados en portales legacy). El UI puede pasar `includeArchived=true`
// si necesita mostrarlos.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listForms } from '@/lib/services/hubspot/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId    = req.nextUrl.searchParams.get('credentialId');
  const includeArchived = req.nextUrl.searchParams.get('includeArchived') === 'true';

  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'hubspot');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const forms = await listForms(loaded.credentials, { includeArchived });
    return NextResponse.json({ success: true, forms });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
