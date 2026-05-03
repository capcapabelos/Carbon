// ═══════════════════════════════════════════════════════════════════
// GET /api/services/googleSheets/spreadsheets?credentialId=...
//
// Returns the list of Google Sheets accesibles vía la OAuth2 credential
// (filtrados a mimeType=spreadsheet, ordenados por modifiedTime desc).
// Used por el Step 2 del wizard (locator picker — Fase 10.5) como root
// del chain `spreadsheet → sheet`.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listSpreadsheets } from '@/lib/services/googleSheets/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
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
    const spreadsheets = await listSpreadsheets(loaded.credentials);
    return NextResponse.json({ success: true, spreadsheets });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
