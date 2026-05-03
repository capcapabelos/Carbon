// ═══════════════════════════════════════════════════════════════════
// GET /api/services/awsDynamoDb/tables?credentialId=...&region=...
//
// Returns the list of DynamoDB tables in the given region for the
// credential. Used by el Step 2 del wizard (locator picker — Fase 6.3)
// para que el ingeniero pickee region → table sin tipear nombres.
//
// `region` es opcional: si no se pasa, se usa el default de la credential
// (creds.region) o `us-east-1` final fallback.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listTables } from '@/lib/services/awsDynamoDb/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  const region       = req.nextUrl.searchParams.get('region') || undefined;

  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'awsdynamodb');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const tables = await listTables(loaded.credentials, region);
    return NextResponse.json({ success: true, tables });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
