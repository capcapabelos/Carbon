// ═══════════════════════════════════════════════════════════════════
// GET /api/services/googleBigQuery/locations?credentialId=...
//
// Returns la lista estática de BigQuery locations (multi-regions + 39
// regions populares). Mismo patrón que `awsDynamoDb/regions` —
// BigQuery no expone una API "list locations", así que la mantenemos
// hardcoded en `lib/services/googleBigQuery/schema.ts:listLocations()`.
//
// El `credentialId` se acepta por consistencia con los otros locator
// endpoints, pero NO es required — el endpoint es estático y no necesita
// auth contra GCP. Sí exigimos `requirePermission('view')` para que el
// listado quede protegido por la sesión del workspace.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { listLocations } from '@/lib/services/googleBigQuery/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  // credentialId no se usa para resolver — solo para mantener el patrón
  // de los demás locator endpoints. No es 400 si falta.
  void req.nextUrl.searchParams.get('credentialId');

  return NextResponse.json({ success: true, locations: listLocations() });
}
