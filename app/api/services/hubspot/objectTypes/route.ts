// ═══════════════════════════════════════════════════════════════════
// GET /api/services/hubspot/objectTypes?credentialId=...
//
// Returns la lista estática de los 6 supported resources de HubSpot
// (decisión Fase 11.0). Used por el Step 2 del wizard (locator picker
// — Fase 11.5) como root del chain. Custom objects vendrán en Fase 12.
//
// Mismo patrón que `awsDynamoDb/regions` y `googleBigQuery/locations`:
// el credentialId se acepta por consistencia con los demás endpoints
// (route handler protegido por `requirePermission`), pero NO es required
// — la lista es estática y no necesita auth contra HubSpot.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { listObjectTypes } from '@/lib/services/hubspot/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  // credentialId no se usa para resolver — solo para mantener el patrón
  // de los demás locator endpoints. No es 400 si falta.
  void req.nextUrl.searchParams.get('credentialId');

  return NextResponse.json({ success: true, objectTypes: listObjectTypes() });
}
