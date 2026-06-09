// app/api/projects/name-available/route.ts
//
// GET /api/projects/name-available?fileId=<project_files.id>&name=<candidate>
//   → { available: boolean }
//
// Drives the inline-rename red-X / green-tick. Resolves the artifact's
// (project_id, parent_id, type) from its project_files row, then checks
// whether a SIBLING of the same type in the same folder already owns the
// candidate name (case-insensitive), excluding the row itself. This is
// the read-side twin of the ux_project_files_artifact_path unique index
// (migration 20261117) — same scope, so the UI never disagrees with the
// constraint the commit will hit.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { searchParams } = new URL(request.url);
    const fileId = searchParams.get('fileId')?.trim();
    const name = searchParams.get('name')?.trim();

    if (!fileId || !name) {
      return NextResponse.json({ error: 'fileId and name required' }, { status: 400 });
    }

    // Resolve the row's coordinates. If it's gone / RLS-hidden, don't
    // block the user — report available and let the commit be the
    // authority (the unique index still guards the write).
    const { data: self, error: selfErr } = await supabaseRLS
      .from('project_files')
      .select('id, project_id, parent_id, type')
      .eq('id', fileId)
      .maybeSingle<{ id: string; project_id: string; parent_id: string | null; type: string }>();

    if (selfErr) {
      return NextResponse.json({ error: 'lookup_failed', message: selfErr.message }, { status: 500 });
    }
    if (!self) {
      return NextResponse.json({ available: true });
    }

    let q = supabaseRLS
      .from('project_files')
      .select('id, name')
      .eq('project_id', self.project_id)
      .eq('type', self.type)
      .eq('trash_status', 'active')
      .neq('id', self.id)
      .limit(1000);

    q = self.parent_id === null
      ? q.is('parent_id', null)
      : q.eq('parent_id', self.parent_id);

    const { data: siblings, error: sibErr } = await q.returns<Array<{ id: string; name: string }>>();
    if (sibErr) {
      return NextResponse.json({ error: 'lookup_failed', message: sibErr.message }, { status: 500 });
    }

    const wanted = name.toLowerCase();
    const taken = (siblings ?? []).some((s) => (s.name ?? '').trim().toLowerCase() === wanted);

    return NextResponse.json({ available: !taken });
  });
}
