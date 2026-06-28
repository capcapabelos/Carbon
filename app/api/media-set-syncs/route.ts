// app/api/media-set-syncs/route.ts
// GET /api/media-set-syncs?credentialId=<id>
//   Lists the media set syncs for a source connection. A media set sync IS the
//   output media set (project_files type=media_set) carrying a `media_sync`
//   config in its metadata; we list the ones whose media_sync.credentialId
//   matches the source. Workspace-scoped via RLS.
//   → { syncs: [<project_files row>] }

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = request.nextUrl.searchParams.get('credentialId');
  if (!credentialId) return NextResponse.json({ syncs: [] });

  const { data, error } = await supabaseAdmin
    .from('project_files')
    .select('id, name, type, project_id, parent_id, metadata, created_at')
    .eq('type', 'media_set')
    .eq('metadata->media_sync->>credentialId', credentialId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[media-set-syncs] list error:', error.message);
    return NextResponse.json({ syncs: [], error: error.message }, { status: 200 });
  }
  return NextResponse.json({ syncs: data || [] });
}
