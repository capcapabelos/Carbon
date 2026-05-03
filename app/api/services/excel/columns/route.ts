// ═══════════════════════════════════════════════════════════════════
// GET /api/services/excel/columns
//   ?credentialId=...&workbookId=...&table=...&driveId=...&sampleSize=N
//
// Returns el schema completo de un Excel Table: metadata + columns
// (con type inference per column from sample) + rangeAddress + rowCount.
//
// El schema layer hace 3 round-trips (table meta + range con values/
// formulas/numberFormat + columns metadata). Este endpoint los wrappea
// y devuelve el shape consolidado — el UI adapter Fase 14.5 lo consume
// para poblar dropdowns + native type config con types pre-inferred.
//
// Used por el wizard locator chain como step terminal (después de
// table picker). El response shape es `ExcelTableSchema`.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getTableSchema } from '@/lib/services/excel/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const workbookId   = sp.get('workbookId');
  // Aceptamos `table` (más natural en URL) o `tableNameOrId` (el nombre
  // del param en el schema layer). UI puede usar cualquiera.
  const tableNameOrId = sp.get('table') ?? sp.get('tableNameOrId');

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
  if (!tableNameOrId) {
    return NextResponse.json(
      { success: false, error: "table query param is required (Table name or ID)" },
      { status: 400 },
    );
  }

  const driveId = sp.get('driveId') ?? undefined;
  const sampleSizeRaw = sp.get('sampleSize');
  const sampleSize = (() => {
    if (!sampleSizeRaw) return undefined;
    const n = Number(sampleSizeRaw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  })();

  const loaded = await loadServiceCredentials(credentialId, 'excel');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const schema = await getTableSchema(loaded.credentials, workbookId, tableNameOrId, {
      ...(driveId    ? { driveId }    : {}),
      ...(sampleSize ? { sampleSize } : {}),
    });
    return NextResponse.json({ success: true, schema });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
