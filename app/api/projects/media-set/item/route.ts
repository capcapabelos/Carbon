// app/api/projects/media-set/item/route.ts
//
// GET /api/projects/media-set/item?datasetId=<id>&rid=<mediaItemRid>
//   → 302 redirect to a short-lived signed URL for the item's bytes.
//
// The media-set gallery renders thumbnails through this endpoint instead of a
// raw storage URL: the bucket is private, so a per-request signed URL is the
// only way the browser can fetch the bytes — and routing through here lets RLS
// gate access (the dataset must be visible to the caller's workspace). The
// storage path lives in each manifest row's media_reference JSON.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

const BUCKET = 'project-files';
const SIGNED_URL_TTL_SECONDS = 300;

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const url = new URL(request.url);
    const datasetId = url.searchParams.get('datasetId');
    const rid = url.searchParams.get('rid');
    // When present, force a download with this filename instead of inline view.
    const download = url.searchParams.get('download');
    if (!datasetId || !rid) {
      return NextResponse.json({ error: 'datasetId and rid are required' }, { status: 400 });
    }

    // RLS gate: the backing dataset must resolve for this session/workspace.
    const { data: ds } = await supabaseRLS
      .from('datasets')
      .select('id, workspace_id')
      .eq('id', datasetId)
      .maybeSingle<{ id: string; workspace_id: string }>();
    if (!ds || ds.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    // Resolve the manifest row carrying this media item, then its storage path.
    const __src = await resolveDatasetRowSource('mediaset.item', datasetId, { workspaceId: ctx.workspaceId });
    const { data: row } = await __src.run({
      postgres: () =>
        supabaseAdmin
          .from('dataset_rows')
          .select('data')
          .eq('dataset_id', datasetId)
          .eq('data->>media_item_rid', rid)
          .limit(1)
          .maybeSingle<{ data: Record<string, any> }>(),
    });
    if (!row) {
      return NextResponse.json({ error: 'item_not_found' }, { status: 404 });
    }

    let storagePath = '';
    try {
      const ref = typeof row.data.media_reference === 'string'
        ? JSON.parse(row.data.media_reference)
        : row.data.media_reference;
      storagePath = ref?.storagePath || '';
    } catch { /* leave empty → 404 below */ }
    if (!storagePath) {
      return NextResponse.json({ error: 'no_storage_path' }, { status: 404 });
    }

    const { data: signed, error } = await supabaseAdmin.storage
      .from(BUCKET)
      .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS, download ? { download } : undefined);
    if (error || !signed?.signedUrl) {
      return NextResponse.json({ error: 'sign_failed', message: error?.message }, { status: 500 });
    }

    return NextResponse.redirect(signed.signedUrl, 302);
  });
}
