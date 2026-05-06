// app/api/pages/backlinks/route.ts
/**
 * Backlinks API — Retrieve bidirectional links for Notepads
 *
 * GET /api/pages/backlinks?resourceId=X&resourceType=Y
 *   Returns all notepads (pages) that embed or link to the specified resource.
 *
 * GET /api/pages/backlinks?pageId=X
 *   Returns all resources that are referenced BY the specified notepad (page).
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const url = new URL(request.url);
  const resourceId = url.searchParams.get('resourceId');
  const resourceType = url.searchParams.get('resourceType');
  const pageId = url.searchParams.get('pageId');

  // Case 1: Inbound links (Who links to this resource?)
  //
  // Manual 2-step join — instead of relying on PostgREST's embed
  // syntax (`project_files!inner(...)`), which intermittently fails
  // with PGRST200 when the schema cache loses sight of the
  // page_backlinks → project_files FK. Both queries hit indexed
  // columns and RLS scopes each one independently, so tenancy
  // semantics + ordering are unchanged from the original embed.
  if (resourceId) {
    let backlinksQuery = supabaseRLS
      .from('page_backlinks')
      .select(
        'id, page_file_id, resource_id, resource_type, resource_name, block_id, block_type, created_at',
      )
      .eq('resource_id', resourceId)
      .order('created_at', { ascending: false });

    if (resourceType) {
      backlinksQuery = backlinksQuery.eq('resource_type', resourceType);
    }

    const { data: rawBacklinks, error: blErr } = await backlinksQuery;
    if (blErr) {
      console.error('[Backlinks API] Error fetching inbound links:', blErr);
      return NextResponse.json({ error: blErr.message }, { status: 500 });
    }

    const rows = rawBacklinks ?? [];
    if (rows.length === 0) {
      return NextResponse.json({ backlinks: [] });
    }

    const pageFileIds = Array.from(
      new Set(
        rows
          .map((r: any) => r.page_file_id)
          .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0),
      ),
    );

    let pageFiles: Array<{
      id: string;
      name: string;
      updated_at: string | null;
      project_id: string | null;
    }> = [];
    if (pageFileIds.length > 0) {
      const { data: pfData, error: pfErr } = await supabaseRLS
        .from('project_files')
        .select('id, name, updated_at, project_id')
        .in('id', pageFileIds);
      if (pfErr) {
        console.error('[Backlinks API] Error fetching project_files:', pfErr);
        return NextResponse.json({ error: pfErr.message }, { status: 500 });
      }
      pageFiles = (pfData ?? []) as typeof pageFiles;
    }

    const fileMap = new Map(pageFiles.map((f) => [f.id, f]));

    // Drop rows whose page_file is missing — mirrors `!inner` semantics
    // (RLS may also hide files the caller can't read, in which case the
    // backlink reference is meaningless to surface).
    const backlinks = rows
      .map((row: any) => {
        const file = fileMap.get(row.page_file_id);
        if (!file) return null;
        return {
          id: row.id,
          block_id: row.block_id,
          block_type: row.block_type,
          created_at: row.created_at,
          pageId: file.id,
          pageName: file.name,
          projectId: file.project_id,
          updatedAt: file.updated_at,
        };
      })
      .filter((x: any) => x !== null);

    return NextResponse.json({ backlinks });
  }

  // Case 2: Outbound links (What does this page link to?)
  if (pageId) {
    const { data, error } = await supabaseRLS
      .from('page_backlinks')
      .select(`
        id,
        resource_id,
        resource_type,
        resource_name,
        block_id,
        block_type,
        created_at
      `)
      .eq('page_file_id', pageId)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('[Backlinks API] Error fetching outbound links:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ references: data || [] });
  }

  return NextResponse.json(
    { error: 'Must provide either resourceId or pageId' },
    { status: 400 }
  );
}
