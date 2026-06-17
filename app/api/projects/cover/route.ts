// app/api/projects/cover/route.ts
//
// GET /api/projects/cover?projectId=<id>   → { content, updatedAt }
// PUT /api/projects/cover  { projectId, content }  → upsert (one cover/project)
//
// Backs the "Cover page" tab in Project & Files. RLS scopes access to the
// project's visibility (project_cover_pages policy delegates to user_projects).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const projectId = new URL(request.url).searchParams.get('projectId')?.trim();
    if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });

    const { data, error } = await supabaseRLS
      .from('project_cover_pages')
      .select('content, updated_at')
      .eq('project_id', projectId)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: 'cover_failed', message: error.message }, { status: 500 });
    }

    return NextResponse.json({ content: data?.content ?? '', updatedAt: data?.updated_at ?? null });
  });
}

export async function PUT(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    const { projectId, content } = body;
    if (!projectId || typeof content !== 'string') {
      return NextResponse.json({ error: 'projectId and content required' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const { error } = await supabaseRLS
      .from('project_cover_pages')
      .upsert(
        { project_id: projectId, workspace_id: workspaceId, content, updated_by: userId, updated_at: now },
        { onConflict: 'project_id' },
      );

    if (error) {
      return NextResponse.json({ error: 'cover_save_failed', message: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, updatedAt: now });
  });
}
