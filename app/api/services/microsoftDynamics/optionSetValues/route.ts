// ═══════════════════════════════════════════════════════════════════
// GET /api/services/microsoftDynamics/optionSetValues
//   ?credentialId=...&entity=...&attribute=...
//
// Returns los option set values del attribute (Picklist/State/Status/
// MultiSelectPicklist). Used por el UI adapter Fase 13.5 para poblar
// dropdowns en outbound bindings (cuando el user declara un value
// static para un picklist) y por validateBody warnings (cuando el
// value declarado no existe en el set permitido).
//
// El handler delega en describeEntity + hydration vía casting endpoint
// `/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$expand=OptionSet,
// GlobalOptionSet`. Si describeEntity ya hidrato las options inline
// (concurrent en Fase 13.1), las devuelve cacheadas — sin round-trip
// extra.
//
// Útil incluso cuando `getAttributes` ya las trae: para entities
// con >30 picklists (cap de hydration), el wizard puede pedirlos
// on-demand cuando el user pickea el field.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getOptionSetValues } from '@/lib/services/microsoftDynamics/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const entity       = sp.get('entity');
  const attribute    = sp.get('attribute');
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
  if (!attribute) {
    return NextResponse.json(
      { success: false, error: 'attribute query param is required' },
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
    const optionSetValues = await getOptionSetValues(loaded.credentials, entity, attribute);
    return NextResponse.json({ success: true, optionSetValues });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
