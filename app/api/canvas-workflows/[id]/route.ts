// app/api/canvas-workflows/[id]/route.ts
// API Route for single workflow operations (GET, PATCH, DELETE)

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type {
  CanvasWorkflowDB,
  UpdateWorkflowRequest,
} from '@/lib/canvas/types';
import { 
  dbToFrontend, 
  generateVersionId, 
  hasVersionConflict 
} from '@/lib/canvas/types';

// Supabase admin client
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  }
);

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/canvas-workflows/[id]
 * Get a single workflow by ID
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const userId = request.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 401 }
      );
    }

    // Fetch workflow
    const { data, error } = await supabaseAdmin
      .from('canvas_workflows')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json(
          { success: false, error: 'Workflow not found' },
          { status: 404 }
        );
      }
      console.error('[GET /api/canvas-workflows/[id]] Error:', error);
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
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
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/canvas-workflows/[id]
 * Update a workflow
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const userId = request.headers.get('X-User-Id');
    const forceSave = request.nextUrl.searchParams.get('forceSave') === 'true';
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 401 }
      );
    }

    // Parse request body
    const body: UpdateWorkflowRequest = await request.json();

    // Fetch current workflow
    const { data: currentWorkflow, error: fetchError } = await supabaseAdmin
      .from('canvas_workflows')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .single();

    if (fetchError) {
      if (fetchError.code === 'PGRST116') {
        return NextResponse.json(
          { success: false, error: 'Workflow not found' },
          { status: 404 }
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
          { status: 409 }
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

    // Build update data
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
    if (body.isActive !== undefined) updateData.is_active = body.isActive;
    if (body.isArchived !== undefined) updateData.is_archived = body.isArchived;

    // Update workflow
    const { data: updatedWorkflow, error: updateError } = await supabaseAdmin
      .from('canvas_workflows')
      .update(updateData)
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();

    if (updateError) {
      console.error('[PATCH /api/canvas-workflows/[id]] Error:', updateError);
      return NextResponse.json(
        { success: false, error: updateError.message },
        { status: 500 }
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
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/canvas-workflows/[id]
 * Delete a workflow (soft delete by default, permanent with ?permanent=true)
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const userId = request.headers.get('X-User-Id');
    const permanent = request.nextUrl.searchParams.get('permanent') === 'true';
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 401 }
      );
    }

    // Check if workflow exists
    const { data: existing, error: checkError } = await supabaseAdmin
      .from('canvas_workflows')
      .select('id, is_archived')
      .eq('id', id)
      .eq('user_id', userId)
      .single();

    if (checkError || !existing) {
      return NextResponse.json(
        { success: false, error: 'Workflow not found' },
        { status: 404 }
      );
    }

    if (permanent) {
      // Permanent deletion (only allowed if already archived)
      if (!existing.is_archived) {
        return NextResponse.json(
          { success: false, error: 'Workflow must be archived before permanent deletion' },
          { status: 400 }
        );
      }

      const { error: deleteError } = await supabaseAdmin
        .from('canvas_workflows')
        .delete()
        .eq('id', id)
        .eq('user_id', userId);

      if (deleteError) {
        console.error('[DELETE /api/canvas-workflows/[id]] Error:', deleteError);
        return NextResponse.json(
          { success: false, error: deleteError.message },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: 'Workflow permanently deleted',
      });

    } else {
      // Soft delete (archive)
      const { data: archivedWorkflow, error: archiveError } = await supabaseAdmin
        .from('canvas_workflows')
        .update({ 
          is_archived: true,
          is_active: false,
        })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (archiveError) {
        console.error('[DELETE /api/canvas-workflows/[id]] Error:', archiveError);
        return NextResponse.json(
          { success: false, error: archiveError.message },
          { status: 500 }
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
      { status: 500 }
    );
  }
}