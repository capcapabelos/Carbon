// ═══════════════════════════════════════════════════════════════════
// GET /api/services/googleSheets/sheets?credentialId=...&spreadsheetId=...
//
// Returns la lista de sheets (tabs) dentro del spreadsheet seleccionado.
// Depende del `spreadsheetId` del locator anterior (chain `spreadsheet → sheet`).
//
// Cada entry incluye `id` (numeric sheetId), `title` (display), `rowCount`,
// `columnCount`, y `type` (GRID/OBJECT/UNKNOWN). El UI puede filtrar a
// type=GRID si solo quiere sheets queryables (los OBJECT son charts/forms
// embebidos sin grid de cells).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listSheets } from '@/lib/services/googleSheets/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId  = req.nextUrl.searchParams.get('credentialId');
  const spreadsheetId = req.nextUrl.searchParams.get('spreadsheetId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!spreadsheetId) {
    return NextResponse.json(
      { success: false, error: 'spreadsheetId query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'googlesheets');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const sheets = await listSheets(loaded.credentials, spreadsheetId);
    return NextResponse.json({ success: true, sheets });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
