 // app/api/canvas-workflows/route.ts
// API Route for creating and listing canvas workflows

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type {
  CanvasWorkflowDB,
  CreateWorkflowRequest,
  WorkflowListFilters,
} from '@/lib/canvas/types';
import { dbToFrontend, generateVersionId } from '@/lib/canvas/types';

// Supabase admin client (bypasses RLS)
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

/**
 * GET /api/canvas-workflows
 * List workflows for a user with optional filters
 */
export async function GET(request: NextRequest) {
  try {
    // Get user ID from header (set by frontend)
    const userId = request.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 401 }
      );
    }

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
    };

    // Build query
    let query = supabaseAdmin
      .from('canvas_workflows')
      .select('*', { count: 'exact' })
      .eq('user_id', userId);

    // Apply filters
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

    // Apply sorting
    const sortColumn = filters.sortBy === 'name' ? 'name' : 
                       filters.sortBy === 'createdAt' ? 'created_at' : 'updated_at';
    query = query.order(sortColumn, { ascending: filters.sortOrder === 'asc' });

    // Apply pagination
    query = query.range(
      filters.offset!, 
      filters.offset! + filters.limit! - 1
    );

    const { data, error, count } = await query;

    if (error) {
      console.error('[GET /api/canvas-workflows] Error:', error);
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
      );
    }

    // Convert to frontend format
    const workflows = (data || []).map((w: CanvasWorkflowDB) => dbToFrontend(w));

    return NextResponse.json({
      success: true,
      data: workflows,
      total: count || 0,
    });

  } catch (error: any) {
    console.error('[GET /api/canvas-workflows] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/canvas-workflows
 * Create a new workflow
 */
export async function POST(request: NextRequest) {
  try {
    // Get user ID from header
    const userId = request.headers.get('X-User-Id');
    
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 401 }
      );
    }

    // Parse request body
    const body: CreateWorkflowRequest = await request.json();

    // Validate required fields
    if (!body.nodes || !Array.isArray(body.nodes)) {
      return NextResponse.json(
        { success: false, error: 'nodes must be an array' },
        { status: 400 }
      );
    }

    if (!body.connections || typeof body.connections !== 'object') {
      return NextResponse.json(
        { success: false, error: 'connections must be an object' },
        { status: 400 }
      );
    }

    // Generate version ID
    const versionId = generateVersionId();

    // Prepare workflow data
    const workflowData: Partial<CanvasWorkflowDB> = {
      user_id: userId,
      name: body.name || 'Untitled Workflow',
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
    };

    // Insert into database
    const { data, error } = await supabaseAdmin
      .from('canvas_workflows')
      .insert(workflowData)
      .select()
      .single();

    if (error) {
      console.error('[POST /api/canvas-workflows] Error:', error);
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
      );
    }

    // Convert to frontend format
    const workflow = dbToFrontend(data as CanvasWorkflowDB);

    return NextResponse.json({
      success: true,
      data: workflow,
      versionId,
    }, { status: 201 });

  } catch (error: any) {
    console.error('[POST /api/canvas-workflows] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}