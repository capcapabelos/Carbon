/**
 * POST /api/canvas-workflows/[id]/activate — Activate workflow schedule
 * DELETE /api/canvas-workflows/[id]/activate — Deactivate workflow schedule
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import {
  activateSchedule,
  deactivateSchedule,
} from '@/lib/workers/schedule/schedule-manager';

type RouteParams = { params: Promise<{ id: string }> };

// ============================================================================
// POST — Activate
// ============================================================================

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id: workflowId } = await params;
    const userId = request.headers.get('X-User-Id');

    if (!userId) {
      return NextResponse.json({ success: false, error: 'Missing X-User-Id header' }, { status: 401 });
    }

    // Load workflow
    const { data: workflow, error } = await supabaseAdmin
      .from('canvas_workflows')
      .select('*')
      .eq('id', workflowId)
      .eq('user_id', userId)
      .single();

    if (error || !workflow) {
      return NextResponse.json({ success: false, error: 'Workflow not found' }, { status: 404 });
    }

    if (workflow.is_active) {
      return NextResponse.json({ success: false, error: 'Workflow is already active' }, { status: 400 });
    }

    // Find trigger node
    const nodes = workflow.nodes || [];
    const triggerNode = nodes.find((n: any) => {
      const name = (n.data?.nodeName || '').toLowerCase();
      return name.includes('trigger') ||
        n.data?.render?.options?.trigger === true ||
        (Array.isArray(n.data?.inputs) && n.data.inputs.length === 0);
    });

    if (!triggerNode) {
      return NextResponse.json({ success: false, error: 'No trigger node found in workflow' }, { status: 400 });
    }

    // Check that it's a schedule trigger
    const nodeName = (triggerNode.data?.nodeName || '').toLowerCase();
    const isSchedule = nodeName.includes('schedule') || nodeName.includes('cron');
    if (!isSchedule) {
      return NextResponse.json({
        success: false,
        error: 'Only Schedule Trigger workflows can be activated. Manual triggers must be executed manually.',
      }, { status: 400 });
    }

    // Create repeatable job
    const { jobKey, repeatConfig } = await activateSchedule(workflowId, userId, triggerNode);

    // Update workflow status
    const meta = workflow.meta || {};
    await supabaseAdmin
      .from('canvas_workflows')
      .update({
        is_active: true,
        meta: {
          ...meta,
          schedule_job_key: jobKey,
          schedule_config: repeatConfig,
          activated_at: new Date().toISOString(),
        },
      })
      .eq('id', workflowId);

    return NextResponse.json({
      success: true,
      jobKey,
      repeatConfig,
    });
  } catch (err: any) {
    console.error('[activate] Error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Deactivate
// ============================================================================

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id: workflowId } = await params;
    const userId = request.headers.get('X-User-Id');

    if (!userId) {
      return NextResponse.json({ success: false, error: 'Missing X-User-Id header' }, { status: 401 });
    }

    // Load workflow
    const { data: workflow, error } = await supabaseAdmin
      .from('canvas_workflows')
      .select('id, user_id, is_active, meta')
      .eq('id', workflowId)
      .eq('user_id', userId)
      .single();

    if (error || !workflow) {
      return NextResponse.json({ success: false, error: 'Workflow not found' }, { status: 404 });
    }

    if (!workflow.is_active) {
      return NextResponse.json({ success: false, error: 'Workflow is already inactive' }, { status: 400 });
    }

    // Remove repeatable job
    await deactivateSchedule(workflowId);

    // Update workflow status
    const meta = workflow.meta || {};
    await supabaseAdmin
      .from('canvas_workflows')
      .update({
        is_active: false,
        meta: {
          ...meta,
          schedule_job_key: null,
          schedule_config: null,
          deactivated_at: new Date().toISOString(),
        },
      })
      .eq('id', workflowId);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[deactivate] Error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
