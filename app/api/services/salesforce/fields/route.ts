// ═══════════════════════════════════════════════════════════════════
// GET /api/services/salesforce/fields?credentialId=...&sObject=...
//
// Returns los fields del sObject describe normalizados con `nativeType`
// resuelto + `writable` flag. Cubre standard + custom uniformemente.
//
// Used por el wizard locator chain como step terminal (después de
// sObject [+ recordType]). El UI adapter Fase 12.5 lo consume para
// poblar dropdowns + native type config.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getFields } from '@/lib/services/salesforce/schema';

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
    const fields = await getFields(loaded.credentials, sObject);
    return NextResponse.json({ success: true, fields });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
