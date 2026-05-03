// ═══════════════════════════════════════════════════════════════════
// GET /api/services/salesforce/picklistValues?credentialId=...&sObject=...&field=...
//
// Status: RESERVED for Fase 13 (no caller activo en Fase 12).
//
// Justificación de mantenerlo aún sin consumer
// ────────────────────────────────────────────
// El handshake adapter (Fase 12.3) emite los picklist values inline en
// `serviceData.fields[].picklistValues` durante `discoverSchema`. Eso
// alcanza para los dos casos handshake-time:
//   · UI `NativeTypeConfig` dropdown — lee de `serviceField.picklistValues`.
//   · `validateBody` Rule 7 (membership check) — usa el snapshot.
//
// Este endpoint cubre escenarios que Fase 12 difiere a Fase 13:
//   1. Record-type-specific filtering — el snapshot solo trae el master
//      picklist set; cuando un sObject tiene multi-RT con picklist values
//      diferentes per RT, el caller necesita refetchear con el RT id.
//      SF expone el endpoint dedicado `/ui-api/object-info/{name}/
//      picklist-values/{rtId}/{field}` — wrapper futuro.
//   2. Refetch on-demand desde la UI sin re-discoverSchema completo
//      (cuando user cambia field selection mid-mapping).
//
// El endpoint sigue el contrato + RLS scoping de los demás (`sObjects`,
// `recordTypes`, `fields`), así que no rompe ninguna invariante. Tests
// pasan porque la `loadServiceCredentials` policy + auth check funcionan
// igual que en sus hermanos.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getPicklistValues } from '@/lib/services/salesforce/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const sObject      = sp.get('sObject');
  const field        = sp.get('field');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!sObject) {
    return NextResponse.json(
      { success: false, error: 'sObject query param is required' },
      { status: 400 },
    );
  }
  if (!field) {
    return NextResponse.json(
      { success: false, error: 'field query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'salesforce');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const picklistValues = await getPicklistValues(loaded.credentials, sObject, field);
    return NextResponse.json({ success: true, picklistValues });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
