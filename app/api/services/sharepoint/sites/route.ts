// ═══════════════════════════════════════════════════════════════════
// GET /api/services/sharepoint/sites?credentialId=...&filters
//
// Query params:
//   · credentialId — required
//   · query        — opt — search term, default `*` (todos los sites
//                    accesibles via search index del tenant).
//   · pageSize     — opt — Graph cap 200, default 100.
//   · maxPages     — opt — pagination cap, default 50 (= 5K sites).
//
// Returns la lista de SharePoint sites accesibles via Microsoft Graph.
// Used por el wizard locator picker como root del chain (Step 1).
//
// Default sort: items con `lastModifiedDateTime` antes (most recent
// first), después items sin timestamp ordenados por displayName asc.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listSites, type ListSitesOptions } from '@/lib/services/sharepoint/schema';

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

  const opts: ListSitesOptions = {};
  const query = sp.get('query');
  if (query) opts.query = query;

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

  const loaded = await loadServiceCredentials(credentialId, 'microsoftsharepoint');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const sites = await listSites(loaded.credentials, opts);
    return NextResponse.json({ success: true, sites });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
