// app/api/cdc-syncs/runs/[id]/route.ts
// Read the status of a CDC activation run (the source's CDC syncs tab polls this
// while a sync activates / streams). RLS scopes the row to the caller's workspace.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withRLSContext(() => handleGET(id));
}

async function handleGET(id: string) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { data, error } = await supabaseRLS
    .from('cdc_sync_runs')
    .select('id, cdc_sync_id, status, slot_name, publication_name, dataset_name, rows_snapshotted, events_streamed, last_lsn, error_code, error_message, started_at, finished_at, heartbeat_at, created_at')
    .eq('id', id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'run_not_found' }, { status: 404 });
  return NextResponse.json({ run: data });
}
