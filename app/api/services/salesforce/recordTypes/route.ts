// ═══════════════════════════════════════════════════════════════════
// GET /api/services/salesforce/recordTypes?credentialId=...&sObject=...
//
// Returns los record types disponibles para un sObject. Used por el
// wizard locator chain en sObjects que soportan multi-RT (Account,
// Opportunity, Case, Lead) — la elección de record type afecta los
// required fields + picklist values aplicables.
//
// Filtra master (placeholder, no es un RT real) y los que el caller
// no tiene permiso de usar (available=false).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getRecordTypes } from '@/lib/services/salesforce/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const sObject      = sp.get('sObject');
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

  const loaded = await loadServiceCredentials(credentialId, 'salesforce');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const recordTypes = await getRecordTypes(loaded.credentials, sObject);
    return NextResponse.json({ success: true, recordTypes });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
