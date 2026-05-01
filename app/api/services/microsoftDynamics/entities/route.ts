// ═══════════════════════════════════════════════════════════════════
// GET /api/services/microsoftDynamics/entities?credentialId=...&filters
//
// Query params:
//   · credentialId       — required
//   · advancedFindOnly   — '1' | '0' (default '1' — skipea audit/system tables)
//   · customOnly         — '1' solo entities con publisher prefix (custom)
//   · activityOnly       — '1' solo activity entities (Email/Task/PhoneCall...)
//   · excludeActivity    — '1' filtra activities (no se acumula con activityOnly)
//
// Returns la lista de entities (tables) del org del caller via Web API
// v9.2 `/EntityDefinitions`. Used por el wizard locator picker como root
// del chain (Step 2).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listEntityDefinitions, type ListEntitiesOptions } from '@/lib/services/microsoftDynamics/schema';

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

  const opts: ListEntitiesOptions = {};
  const af = flag('advancedFindOnly');
  if (af !== undefined) opts.advancedFindOnly = af;
  const co = flag('customOnly');
  if (co !== undefined) opts.customOnly = co;
  const ao = flag('activityOnly');
  if (ao !== undefined) opts.activityOnly = ao;
  const ea = flag('excludeActivity');
  if (ea !== undefined) opts.excludeActivity = ea;

  const loaded = await loadServiceCredentials(credentialId, 'microsoftdynamicscrm');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const entities = await listEntityDefinitions(loaded.credentials, opts);
    return NextResponse.json({ success: true, entities });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
