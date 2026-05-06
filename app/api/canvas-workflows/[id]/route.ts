// app/api/canvas-workflows/[id]/route.ts
// API Route for single workflow operations (GET, PATCH, DELETE)
// v2.0 — workspace paradigm (Clerk org + RLS)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import type {
  CanvasWorkflowDB,
  UpdateWorkflowRequest,
} from '@/lib/canvas/types';
import {
  dbToFrontend,
  generateVersionId,
  hasVersionConflict,
} from '@/lib/canvas/types';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/canvas-workflows/[id]
 * Get a single workflow by ID (RLS-scoped to the caller's workspace).
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    const { id } = await params;

    // RLS on canvas_workflows → row invisible outside workspace → single()
    // returns PGRST116 which we translate to 404.
    const { data, error } = await supabaseRLS
      .from('canvas_workflows')
      .select('*')
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json(
          { success: false, error: 'Workflow not found' },
          { status: 404 },
        );
      }
      console.error('[GET /api/canvas-workflows/[id]] Error:', error);
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 },
      );
    }

    const workflow = dbToFrontend(data as CanvasWorkflowDB);

    return NextResponse.json({
      success: true,
      data: workflow,
      versionId: workflow.versionId,
    });

  } catch (error: any) {
    console.error('[GET /api/canvas-workflows/[id]] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}

/**
 * PATCH /api/canvas-workflows/[id]
 * Update a workflow (RLS enforces workspace ownership).
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  try {
    const { id } = await params;
    const forceSave = request.nextUrl.searchParams.get('forceSave') === 'true';

    const body: UpdateWorkflowRequest = await request.json();

    // Fetch current workflow under RLS — invisibility == 404
    const { data: currentWorkflow, error: fetchError } = await supabaseRLS
      .from('canvas_workflows')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchError) {
      if (fetchError.code === 'PGRST116') {
        return NextResponse.json(
          { success: false, error: 'Workflow not found' },
          { status: 404 },
        );
      }
      throw fetchError;
    }

    // Check for version conflict (unless forceSave)
    if (!forceSave && body.expectedVersionId) {
      if (hasVersionConflict(body.expectedVersionId, currentWorkflow.version_id)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Version conflict: The workflow has been modified. Please refresh and try again.',
            code: 'VERSION_CONFLICT',
            currentVersionId: currentWorkflow.version_id,
          },
          { status: 409 },
        );
      }
    }

    // Determine if we need a new version ID
    const nodesChanged = body.nodes !== undefined &&
      JSON.stringify(body.nodes) !== JSON.stringify(currentWorkflow.nodes);
    const connectionsChanged = body.connections !== undefined &&
      JSON.stringify(body.connections) !== JSON.stringify(currentWorkflow.connections);

    const newVersionId = (nodesChanged || connectionsChanged)
      ? generateVersionId()
      : currentWorkflow.version_id;

    const updateData: Partial<CanvasWorkflowDB> = {
      version_id: newVersionId,
    };

    if (body.name !== undefined) updateData.name = body.name;
    if (body.description !== undefined) updateData.description = body.description;
    if (body.nodes !== undefined) updateData.nodes = body.nodes;
    if (body.connections !== undefined) updateData.connections = body.connections;
    if (body.settings !== undefined) updateData.settings = body.settings;
    if (body.pinData !== undefined) updateData.pin_data = body.pinData;
    if (body.meta !== undefined) updateData.meta = body.meta;
    if (body.tags !== undefined) updateData.tags = body.tags;
    // ⛔ SAFETY GUARD: is_active MUST go through the dedicated activation endpoints:
    //   - Activate:   POST   /api/canvas-workflows/[id]/activate
    //   - Deactivate: DELETE /api/canvas-workflows/[id]/activate
    //
    // Bypassing this causes "ghost active" workflows: is_active=true in DB but no
    // trigger (schedule job / webhook / polling) is actually registered — silent failure.
    if (body.isActive !== undefined) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Cannot set is_active via PATCH. ' +
            'Use POST /api/canvas-workflows/[id]/activate to activate, ' +
            'or DELETE /api/canvas-workflows/[id]/activate to deactivate.',
          code: 'USE_ACTIVATE_ENDPOINT',
        },
        { status: 400 },
      );
    }
    if (body.isArchived !== undefined) updateData.is_archived = body.isArchived;

    const { data: updatedWorkflow, error: updateError } = await supabaseRLS
      .from('canvas_workflows')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (updateError) {
      console.error('[PATCH /api/canvas-workflows/[id]] Error:', updateError);
      return NextResponse.json(
        { success: false, error: updateError.message },
        { status: 500 },
      );
    }

    const workflow = dbToFrontend(updatedWorkflow as CanvasWorkflowDB);

    return NextResponse.json({
      success: true,
      data: workflow,
      versionId: newVersionId,
    });

  } catch (error: any) {
    console.error('[PATCH /api/canvas-workflows/[id]] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}

/**
 * DELETE /api/canvas-workflows/[id]
 * Delete a workflow (soft delete by default, permanent with ?permanent=true).
 * RLS enforces workspace ownership on both the existence check and the write.
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  try {
    const { id } = await params;
    const permanent = request.nextUrl.searchParams.get('permanent') === 'true';

    const { data: existing, error: checkError } = await supabaseRLS
      .from('canvas_workflows')
      .select('id, is_archived')
      .eq('id', id)
      .single();

    if (checkError || !existing) {
      return NextResponse.json(
        { success: false, error: 'Workflow not found' },
        { status: 404 },
      );
    }

    if (permanent) {
      // Permanent deletion (only allowed if already archived)
      if (!existing.is_archived) {
        return NextResponse.json(
          { success: false, error: 'Workflow must be archived before permanent deletion' },
          { status: 400 },
        );
      }

      const { error: deleteError } = await supabaseRLS
        .from('canvas_workflows')
        .delete()
        .eq('id', id);

      if (deleteError) {
        console.error('[DELETE /api/canvas-workflows/[id]] Error:', deleteError);
        return NextResponse.json(
          { success: false, error: deleteError.message },
          { status: 500 },
        );
      }

      return NextResponse.json({
        success: true,
        message: 'Workflow permanently deleted',
      });

    } else {
      // Soft delete (archive)
      const { data: archivedWorkflow, error: archiveError } = await supabaseRLS
        .from('canvas_workflows')
        .update({
          is_archived: true,
          is_active: false,
        })
        .eq('id', id)
        .select()
        .single();

      if (archiveError) {
        console.error('[DELETE /api/canvas-workflows/[id]] Error:', archiveError);
        return NextResponse.json(
          { success: false, error: archiveError.message },
          { status: 500 },
        );
      }

      const workflow = dbToFrontend(archivedWorkflow as CanvasWorkflowDB);

      return NextResponse.json({
        success: true,
        data: workflow,
        message: 'Workflow archived',
      });
    }

  } catch (error: any) {
    console.error('[DELETE /api/canvas-workflows/[id]] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}
