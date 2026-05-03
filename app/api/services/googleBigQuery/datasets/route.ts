// ═══════════════════════════════════════════════════════════════════
// GET /api/services/googleBigQuery/datasets?credentialId=...&projectId=...
//
// Returns the list of datasets dentro de un GCP project. Depende del
// `projectId` del locator anterior (chain `project → dataset → table`).
//
// Incluye datasets hidden (`all=true` en el helper) — útil para wizards
// internos que mappean tablas en datasets `_temp_*`.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listDatasets } from '@/lib/services/googleBigQuery/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  const projectId    = req.nextUrl.searchParams.get('projectId');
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

  const loaded = await loadServiceCredentials(credentialId, 'googlebigquery');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const datasets = await listDatasets(loaded.credentials, projectId);
    return NextResponse.json({ success: true, datasets });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
