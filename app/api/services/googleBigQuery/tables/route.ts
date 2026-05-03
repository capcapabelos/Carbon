// ═══════════════════════════════════════════════════════════════════
// GET /api/services/googleBigQuery/tables
//   ?credentialId=...&projectId=...&datasetId=...
//
// Returns the list of tables/views/MVs dentro de un dataset. Depende
// del `datasetId` del locator anterior (chain `project → dataset → table`).
//
// El payload incluye `type` ya normalizado (TABLE/VIEW/MATERIALIZED_VIEW/
// SNAPSHOT/EXTERNAL/CLONE/UNKNOWN). El UI puede filtrar si solo quiere
// tablas escribibles, pero por ahora exponemos todo — `record:getAll` es
// inbound y soporta queryear views/MVs/external sin distinción.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listTables } from '@/lib/services/googleBigQuery/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  const projectId    = req.nextUrl.searchParams.get('projectId');
  const datasetId    = req.nextUrl.searchParams.get('datasetId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!projectId) {
    return NextResponse.json(
      { success: false, error: 'projectId query param is required' },
      { status: 400 },
    );
  }
  if (!datasetId) {
    return NextResponse.json(
      { success: false, error: 'datasetId query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'googlebigquery');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const tables = await listTables(loaded.credentials, projectId, datasetId);
    return NextResponse.json({ success: true, tables });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
