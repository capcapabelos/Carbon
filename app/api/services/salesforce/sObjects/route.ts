// ═══════════════════════════════════════════════════════════════════
// GET /api/services/salesforce/sObjects?credentialId=...&filters
//
// Query params:
//   · credentialId    — required
//   · queryable       — '1' | '0' (default '1' — solo SELECT-able)
//   · createable      — '1' filtra a sObjects con INSERT permission
//   · updateable      — '1' filtra a sObjects con UPDATE permission
//   · triggerable     — '1' filtra a sObjects con Platform Events
//   · customOnly      — '1' solo custom (__c)
//   · standardOnly    — '1' solo standard
//
// Returns la lista de sObjects del org del caller via REST API v59.0.
// Used por el wizard locator picker como root del chain (Step 2).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listSObjects, type ListSObjectsOptions } from '@/lib/services/salesforce/schema';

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

  const flag = (k: string): boolean | undefined => {
    const v = sp.get(k);
    if (v === '1' || v === 'true')  return true;
    if (v === '0' || v === 'false') return false;
    return undefined;
  };

  const opts: ListSObjectsOptions = {};
  const q = flag('queryable');
  if (q !== undefined) opts.queryable = q;
  const c = flag('createable');
  if (c !== undefined) opts.createable = c;
  const u = flag('updateable');
  if (u !== undefined) opts.updateable = u;
  const t = flag('triggerable');
  if (t !== undefined) opts.triggerable = t;
  const co = flag('customOnly');
  if (co !== undefined) opts.customOnly = co;
  const so = flag('standardOnly');
  if (so !== undefined) opts.standardOnly = so;

  const loaded = await loadServiceCredentials(credentialId, 'salesforce');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const sObjects = await listSObjects(loaded.credentials, opts);
    return NextResponse.json({ success: true, sObjects });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
