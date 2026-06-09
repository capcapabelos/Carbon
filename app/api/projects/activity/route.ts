// app/api/projects/activity/route.ts
//
// GET /api/projects/activity?fileId=<project_files.id>
//   → { events: [...], folders: { <id>: name } }
//
// Feeds the Share ▸ Activity tab. Returns the artifact's audit trail
// (file_activity, newest first) plus a lookup of any folder ids the
// events reference, so the client can render "… in 📁 raw" without extra
// round-trips. Actor ids are resolved to names/emails client-side via
// Clerk (the same member list the Access tab loads). RLS scopes the read
// to files the caller can see.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface ActivityRow {
  id: string;
  actor_id: string | null;
  action: string;
  details: Record<string, any> | null;
  created_at: string;
}

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const fileId = new URL(request.url).searchParams.get('fileId')?.trim();
    if (!fileId) return NextResponse.json({ error: 'fileId required' }, { status: 400 });

    const { data, error } = await supabaseRLS
      .from('file_activity')
      .select('id, actor_id, action, details, created_at')
      .eq('file_id', fileId)
      .order('created_at', { ascending: false })
      .limit(200)
      .returns<ActivityRow[]>();

    if (error) {
      return NextResponse.json({ error: 'activity_failed', message: error.message }, { status: 500 });
    }

    const events = data ?? [];

    // Resolve folder names referenced by created/moved events.
    const folderIds = new Set<string>();
    for (const e of events) {
      const d = e.details ?? {};
      for (const k of ['parent_id', 'new_parent_id', 'old_parent_id']) {
        if (typeof d[k] === 'string' && d[k]) folderIds.add(d[k]);
      }
    }

    const folders: Record<string, string> = {};
    if (folderIds.size > 0) {
      const { data: rows } = await supabaseRLS
        .from('project_files')
        .select('id, name')
        .in('id', Array.from(folderIds))
        .returns<Array<{ id: string; name: string }>>();
      for (const r of rows ?? []) folders[r.id] = r.name;
    }

    return NextResponse.json({ events, folders });
  });
}
