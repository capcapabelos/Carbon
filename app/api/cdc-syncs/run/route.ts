// app/api/cdc-syncs/run/route.ts
// (Re)activate a CDC sync — seed a cdc_sync_runs row + enqueue the activation
// job (Phase A: slot/publication + snapshot; then the manager streams). Mirrors
// /api/table-exports/run. The CDC syncs tab calls this to retry a failed sync;
// creating a sync auto-activates via the same trigger.

import { NextRequest, NextResponse } from 'next/server';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { triggerCdcActivation } from '@/lib/cdc/trigger';

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

  const syncId = typeof body?.syncId === 'string' ? body.syncId : '';
  if (!syncId) return NextResponse.json({ error: 'syncId required' }, { status: 400 });

  const result = await triggerCdcActivation(syncId, workspaceId, userId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ runId: result.runId, alreadyActive: result.alreadyActive }, { status: 202 });
}
