// ═══════════════════════════════════════════════════════════════════
// GET /api/services/excel/workbooks?credentialId=...&filters
//
// Query params:
//   · credentialId — required
//   · driveId      — opt — override `/me/drive` con `/drives/{driveId}`
//                    (SharePoint Document Libraries, Teams files).
//                    Sin driveId default = OneDrive del user autenticado.
//   · pageSize     — opt — Graph cap 200, default 100.
//   · maxPages     — opt — pagination cap, default 50 (= 5K workbooks).
//
// Returns la lista de .xlsx workbooks accesibles via Microsoft Graph.
// Used por el wizard locator picker como root del chain (Step 2).
//
// Default sort: most recently modified first (lastModifiedDateTime desc).
// Post-filter: solo files con extension `.xlsx` real.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listWorkbooks, type ListWorkbooksOptions } from '@/lib/services/excel/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }

  const opts: ListWorkbooksOptions = {};
  const driveId = sp.get('driveId');
  if (driveId) opts.driveId = driveId;

  const pageSizeRaw = sp.get('pageSize');
  if (pageSizeRaw) {
    const n = Number(pageSizeRaw);
    if (Number.isFinite(n) && n > 0) opts.pageSize = n;
  }

  const maxPagesRaw = sp.get('maxPages');
  if (maxPagesRaw) {
    const n = Number(maxPagesRaw);
    if (Number.isFinite(n) && n > 0) opts.maxPages = n;
  }

  const loaded = await loadServiceCredentials(credentialId, 'excel');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const workbooks = await listWorkbooks(loaded.credentials, opts);
    return NextResponse.json({ success: true, workbooks });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
