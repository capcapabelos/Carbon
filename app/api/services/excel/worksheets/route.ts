// ═══════════════════════════════════════════════════════════════════
// GET /api/services/excel/worksheets?credentialId=...&workbookId=...&driveId=...
//
// Returns las pestañas (worksheets) de un workbook. Used por el wizard
// locator chain como segundo step después de pickear workbook.
//
// Visibility incluida en el output — el UI puede ocultar Hidden/VeryHidden
// del dropdown si lo prefiere (default: mostrar todas).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listWorksheets } from '@/lib/services/excel/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const workbookId   = sp.get('workbookId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!workbookId) {
    return NextResponse.json(
      { success: false, error: 'workbookId query param is required' },
      { status: 400 },
    );
  }

  const driveId = sp.get('driveId') ?? undefined;

  const loaded = await loadServiceCredentials(credentialId, 'excel');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const worksheets = await listWorksheets(loaded.credentials, workbookId, { driveId });
    return NextResponse.json({ success: true, worksheets });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
