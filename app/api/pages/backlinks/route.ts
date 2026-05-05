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
  if (resourceId) {
    let query = supabaseRLS
      .from('page_backlinks')
      .select(`
        id,
        resource_id,
        resource_type,
        resource_name,
        block_id,
        block_type,
        created_at,
        project_files!inner (
          id,
          name,
          updated_at,
          project_id
        )
      `)
      .eq('resource_id', resourceId)
      .order('created_at', { ascending: false });

    if (resourceType) {
      query = query.eq('resource_type', resourceType);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[Backlinks API] Error fetching inbound links:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Format the response
    const backlinks = (data || []).map((row: any) => ({
      id: row.id,
      block_id: row.block_id,
      block_type: row.block_type,
      created_at: row.created_at,
      pageId: row.project_files.id,
      pageName: row.project_files.name,
      projectId: row.project_files.project_id,
      updatedAt: row.project_files.updated_at,
    }));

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
