// ═══════════════════════════════════════════════════════════════════
// GET /api/services/sharepoint/lists
//   ?credentialId=...&siteId=...&filters
//
// Query params:
//   · credentialId  — required
//   · siteId        — required (composite ID `{host},{coll-guid},{site-guid}`)
//   · includeHidden — opt — '1'|'true' para incluir system lists (Form
//                     Templates, MicroFeed, etc.). Default false.
//   · pageSize      — opt — Graph cap 200, default 100.
//   · maxPages      — opt — pagination cap, default 20 (= 2K lists).
//
// Returns las Lists del site. Default skipea hidden/system lists.
// Used por el wizard locator chain como segundo step después del
// site picker (siteId → list picker).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listLists, type ListListsOptions } from '@/lib/services/sharepoint/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const siteId       = sp.get('siteId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!siteId) {
    return NextResponse.json(
      { success: false, error: 'siteId query param is required' },
      { status: 400 },
    );
  }

  const opts: ListListsOptions = {};
  const includeHiddenRaw = sp.get('includeHidden');
  if (includeHiddenRaw === '1' || includeHiddenRaw === 'true') {
    opts.includeHidden = true;
  }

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
    const lists = await listLists(loaded.credentials, siteId, opts);
    return NextResponse.json({ success: true, lists });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
