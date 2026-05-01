// ═══════════════════════════════════════════════════════════════════
// GET /api/services/excel/tables
//   ?credentialId=...&workbookId=...&worksheetId=...&driveId=...
//
// Returns los Excel Tables del workbook. Default workbook-wide (todas
// las pestañas). Optional `worksheetId` filtra al scope de una sola
// pestaña — útil cuando el user pre-selecciona worksheet en el chain.
//
// Used por el wizard locator chain como tercer step (workbook → worksheet?
// → table). Cuando el user no selecciona worksheet, mostrar todas las
// tables del workbook con su `worksheetId` undefined (workbook-wide
// listing no propaga este field).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listTables } from '@/lib/services/excel/schema';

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

  const driveId     = sp.get('driveId')     ?? undefined;
  const worksheetId = sp.get('worksheetId') ?? undefined;

  const loaded = await loadServiceCredentials(credentialId, 'excel');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const tables = await listTables(loaded.credentials, workbookId, {
      ...(driveId     ? { driveId }     : {}),
      ...(worksheetId ? { worksheetId } : {}),
    });
    return NextResponse.json({ success: true, tables });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
