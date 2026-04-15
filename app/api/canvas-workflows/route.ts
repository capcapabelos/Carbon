// app/api/canvas-workflows/route.ts
// API Route for creating and listing canvas workflows
// v2.0 — workspace paradigm (Clerk org + RLS)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import type {
  CanvasWorkflowDB,
  CreateWorkflowRequest,
  WorkflowListFilters,
} from '@/lib/canvas/types';
import { dbToFrontend, generateVersionId } from '@/lib/canvas/types';

/**
 * GET /api/canvas-workflows
 * List workflows for the current workspace with optional filters.
 * RLS restricts rows to the caller's active workspace automatically.
 *
 * Query params:
 *   folderId — filter workflows belonging to a specific project_files folder
 */
export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    // Parse query parameters
    const { searchParams } = new URL(request.url);
    const filters: WorkflowListFilters = {
      search: searchParams.get('search') || undefined,
      isArchived: searchParams.get('isArchived') === 'true' ? true :
                  searchParams.get('isArchived') === 'false' ? false : undefined,
      isActive: searchParams.get('isActive') === 'true' ? true :
                searchParams.get('isActive') === 'false' ? false : undefined,
      limit: parseInt(searchParams.get('limit') || '50', 10),
      offset: parseInt(searchParams.get('offset') || '0', 10),
      sortBy: (searchParams.get('sortBy') as WorkflowListFilters['sortBy']) || 'updatedAt',
      sortOrder: (searchParams.get('sortOrder') as WorkflowListFilters['sortOrder']) || 'desc',
      folderId: searchParams.get('folderId') || undefined,
    };

    // RLS on canvas_workflows filters by workspace automatically — no
    // need for .eq('user_id', ...) / .eq('created_by', ...).
    let query = supabaseRLS
      .from('canvas_workflows')
      .select('*', { count: 'exact' });

    if (filters.folderId) {
      query = query.eq('folder_id', filters.folderId);
    }

    if (filters.isArchived !== undefined) {
      query = query.eq('is_archived', filters.isArchived);
    } else {
      // Default: exclude archived
      query = query.eq('is_archived', false);
    }

    if (filters.isActive !== undefined) {
      query = query.eq('is_active', filters.isActive);
    }

    if (filters.search) {
      query = query.ilike('name', `%${filters.search}%`);
    }

    const sortColumn = filters.sortBy === 'name' ? 'name' :
                       filters.sortBy === 'createdAt' ? 'created_at' : 'updated_at';
    query = query.order(sortColumn, { ascending: filters.sortOrder === 'asc' });

    query = query.range(
      filters.offset!,
      filters.offset! + filters.limit! - 1,
    );

    const { data, error, count } = await query;

    if (error) {
      console.error('[GET /api/canvas-workflows] Error:', error);
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 },
      );
    }

    const workflows = (data || []).map((w: CanvasWorkflowDB) => dbToFrontend(w));

    // ── Resolve project_id for each folder_id ──
    // project_files is already RLS-migrated, so supabaseRLS is safe here.
    const uniqueFolderIds = [...new Set(
      (data || []).map((w: CanvasWorkflowDB) => w.folder_id).filter(Boolean),
    )] as string[];

    if (uniqueFolderIds.length > 0) {
      try {
        const { data: folders } = await supabaseRLS
          .from('project_files')
          .select('id, project_id')
          .in('id', uniqueFolderIds);

        if (folders && folders.length > 0) {
          const folderProjectMap = new Map(
            folders.map((f: any) => [f.id, f.project_id]),
          );
          for (const wf of workflows) {
            if (wf.folderId && folderProjectMap.has(wf.folderId)) {
              (wf as any).projectId = folderProjectMap.get(wf.folderId);
            }
          }
        }
      } catch (err) {
        console.warn('[GET /api/canvas-workflows] Could not resolve project_ids:', err);
      }
    }

    return NextResponse.json({
      success: true,
      data: workflows,
      total: count || 0,
    });

  } catch (error: any) {
    console.error('[GET /api/canvas-workflows] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}

/**
 * POST /api/canvas-workflows
 * Create a new workflow with dual insert (project_file + canvas_workflow)
 *
 * When folderId + projectId are provided, follows the datasets pattern:
 *   1. Create project_files entry (type='workflow', parent_id=folderId)
 *   2. Create canvas_workflow with file_id pointing to that file
 *   3. Update project_files.source_id = workflow.id
 */
export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  try {
    const body: CreateWorkflowRequest = await request.json();

    if (!body.nodes || !Array.isArray(body.nodes)) {
      return NextResponse.json(
        { success: false, error: 'nodes must be an array' },
        { status: 400 },
      );
    }

    if (!body.connections || typeof body.connections !== 'object') {
      return NextResponse.json(
        { success: false, error: 'connections must be an object' },
        { status: 400 },
      );
    }

    const workflowName = body.name || 'Untitled Workflow';
    const versionId = generateVersionId();
    let fileId: string | null = null;

    // ── Step 1: Create project_file if folder context is provided ──
    if (body.folderId && body.projectId) {
      const { data: file, error: fileErr } = await supabaseRLS
        .from('project_files')
        .insert({
          project_id: body.projectId,
          workspace_id: workspaceId,
          created_by: userId,
          parent_id: body.folderId,
          name: workflowName,
          type: 'workflow',
          source_id: '', // updated in step 3
          metadata: { is_canvas_workflow: true },
          ref_type: 'canvas_sheet',
        } as any)
        .select()
        .single();

      if (fileErr) {
        console.error('[POST /api/canvas-workflows] File creation error:', fileErr);
        return NextResponse.json(
          { success: false, error: `Failed to create project file: ${fileErr.message}` },
          { status: 500 },
        );
      }

      fileId = file.id;
    }

    // ── Step 2: Create canvas_workflow ──
    // workspace_id + created_by are required by RLS. Columns renamed: the
    // old `user_id` is now `created_by`.
    const workflowData = {
      workspace_id: workspaceId,
      created_by: userId,
      name: workflowName,
      description: body.description || null,
      nodes: body.nodes,
      connections: body.connections,
      settings: body.settings || {},
      pin_data: body.pinData || null,
      version_id: versionId,
      is_active: false,
      is_archived: false,
      meta: body.meta || {},
      tags: body.tags || [],
      folder_id: body.folderId || null,
      folder_path: body.folderPath || null,
      file_id: fileId,
    };

    const { data, error } = await supabaseRLS
      .from('canvas_workflows')
      .insert(workflowData as any)
      .select()
      .single();

    if (error) {
      console.error('[POST /api/canvas-workflows] Workflow creation error:', error);
      // Rollback: delete the project_file if we created one
      if (fileId) {
        await supabaseRLS.from('project_files').delete().eq('id', fileId);
      }
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 },
      );
    }

    // ── Step 3: Update project_file.source_id with workflow ID ──
    if (fileId) {
      await supabaseRLS
        .from('project_files')
        .update({ source_id: data.id })
        .eq('id', fileId);
    }

    const workflow = dbToFrontend(data as CanvasWorkflowDB);

    return NextResponse.json({
      success: true,
      data: workflow,
      versionId,
      fileId,
    }, { status: 201 });

  } catch (error: any) {
    console.error('[POST /api/canvas-workflows] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}

