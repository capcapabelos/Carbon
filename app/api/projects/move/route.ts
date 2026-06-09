// app/api/projects/move/route.ts
//
// POST /api/projects/move  body: { fileId, destProjectId, destFolderId? }
//   → { file, moved }
//
// Relocates an artifact anywhere in the workspace (project + folder). The
// folder lives on the project_files row, so that's the source of truth —
// but pipelines / notebooks / graphs each carry their own project_id on a
// satellite table, which we keep in lock-step on a cross-project move.
//
// Collisions: the destination folder may already hold a same-type sibling
// with the same name. The unique index ux_project_files_artifact_path
// (migration 20261117) rejects that → surfaced here as 409 name_in_use.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// Artifact type → satellite table that mirrors project_id (FK = file_id).
const SATELLITE_BY_TYPE: Record<string, string> = {
  pipeline: 'pipelines',
  notebook: 'notebooks',
  graph: 'graphs',
};

export async function POST(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const fileId = typeof body?.fileId === 'string' ? body.fileId.trim() : '';
    const destProjectId = typeof body?.destProjectId === 'string' ? body.destProjectId.trim() : '';
    const destFolderId = typeof body?.destFolderId === 'string' && body.destFolderId.trim()
      ? body.destFolderId.trim()
      : null;
    if (!fileId || !destProjectId) {
      return NextResponse.json({ error: 'fileId and destProjectId required' }, { status: 400 });
    }

    // ── Resolve the artifact's file row (RLS scopes to the workspace) ──
    const { data: file, error: fileErr } = await supabaseRLS
      .from('project_files')
      .select('id, type, project_id, parent_id')
      .eq('id', fileId)
      .maybeSingle<{ id: string; type: string; project_id: string; parent_id: string | null }>();
    if (fileErr) return NextResponse.json({ error: 'lookup_failed', message: fileErr.message }, { status: 500 });
    if (!file) return NextResponse.json({ error: 'file_not_found' }, { status: 404 });

    // ── Validate the destination project (RLS = same workspace) ──
    const { data: destProj, error: projErr } = await supabaseRLS
      .from('user_projects')
      .select('id')
      .eq('id', destProjectId)
      .maybeSingle<{ id: string }>();
    if (projErr) return NextResponse.json({ error: 'lookup_failed', message: projErr.message }, { status: 500 });
    if (!destProj) return NextResponse.json({ error: 'project_not_found' }, { status: 404 });

    // ── Validate the destination folder belongs to the destination project ──
    if (destFolderId) {
      const { data: destFolder, error: folderErr } = await supabaseRLS
        .from('project_files')
        .select('id, type, project_id')
        .eq('id', destFolderId)
        .maybeSingle<{ id: string; type: string; project_id: string }>();
      if (folderErr) return NextResponse.json({ error: 'lookup_failed', message: folderErr.message }, { status: 500 });
      if (!destFolder || destFolder.type !== 'folder' || destFolder.project_id !== destProjectId) {
        return NextResponse.json({ error: 'invalid_destination' }, { status: 400 });
      }
      if (destFolder.id === fileId) {
        return NextResponse.json({ error: 'invalid_destination' }, { status: 400 });
      }
    }

    // ── Already there → no-op ──
    if (file.project_id === destProjectId && (file.parent_id ?? null) === destFolderId) {
      return NextResponse.json({ file, moved: false });
    }

    // ── Relocate the file row (the unique index guards name collisions) ──
    const { data: updated, error: updErr } = await supabaseRLS
      .from('project_files')
      .update({ project_id: destProjectId, parent_id: destFolderId })
      .eq('id', fileId)
      .select()
      .single();
    if (updErr) {
      if ((updErr as { code?: string }).code === '23505') {
        return NextResponse.json(
          { error: 'name_in_use', message: 'An artifact with that name already exists in the destination folder.' },
          { status: 409 },
        );
      }
      return NextResponse.json({ error: 'move_failed', message: updErr.message }, { status: 500 });
    }

    // ── Keep the satellite project_id in lock-step on a cross-project move ──
    const satellite = SATELLITE_BY_TYPE[file.type];
    if (satellite && file.project_id !== destProjectId) {
      const { error: satErr } = await supabaseRLS
        .from(satellite)
        .update({ project_id: destProjectId })
        .eq('file_id', fileId);
      if (satErr) {
        // The file row already moved; the satellite project_id is secondary
        // (home lists key off workspace, not project). Log, don't fail.
        console.warn(`[projects/move] ${satellite} project_id sync failed:`, satErr.message);
      }
    }

    return NextResponse.json({ file: updated, moved: true });
  });
}
