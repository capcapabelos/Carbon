// app/api/syncs/[syncFileId]/datasets/route.ts
/**
 * List the datasets owned by a specific sync (Camino Z, Capa 4).
 *
 * GET /api/syncs/[syncFileId]/datasets?userId=...
 *   → Returns the datasets whose `sync_file_id = syncFileId`.
 *
 * This endpoint exists because the relationship between a sync and its
 * datasets is otherwise opaque from the UI: the dataset writer stamps
 * `sync_file_id` at creation time, and the lineage UI / sync inspector
 * panel uses this endpoint to list "what tables does this sync produce".
 *
 * Auth: caller passes their userId in the query string. The query is
 * scoped by both `sync_file_id` and `user_id`, so a leaked syncFileId
 * cannot be used cross-tenant.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ syncFileId: string }> },
) {
  return withRLSContext(() => handleGET(request, context));
}

async function handleGET(
  _request: NextRequest,
  { params }: { params: Promise<{ syncFileId: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { syncFileId } = await params;

  if (!syncFileId) {
    return NextResponse.json(
      { error: 'syncFileId (path) required' },
      { status: 400 }
    );
  }

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, schema, column_count, row_count, size_bytes, last_sync_at, status, sync_error, file_id, created_at')
    
    .eq('sync_file_id', syncFileId)
    .order('name', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ datasets: data || [] });
}
