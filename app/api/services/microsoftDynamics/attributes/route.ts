// ═══════════════════════════════════════════════════════════════════
// GET /api/services/microsoftDynamics/attributes?credentialId=...&entity=...
//
// Returns los attributes del entity describe normalizados con
// `nativeType` resuelto + `writable` flag + option sets hidratados
// (para Picklist/State/Status/MultiSelectPicklist). Cubre standard +
// custom uniformemente.
//
// Used por el wizard locator chain como step terminal (después de
// entity). El UI adapter Fase 13.5 lo consume para poblar dropdowns
// + native type config.
//
// NOTA: para entities con muchos picklists (>30), el schema layer
// skipea hydration concurrent — el caller puede pedir option sets
// específicos via `/api/services/microsoftDynamics/optionSetValues`.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getAttributes } from '@/lib/services/microsoftDynamics/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const entity       = sp.get('entity');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!entity) {
    return NextResponse.json(
      { success: false, error: 'entity query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'microsoftdynamicscrm');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const attributes = await getAttributes(loaded.credentials, entity);
    return NextResponse.json({ success: true, attributes });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
