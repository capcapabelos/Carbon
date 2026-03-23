// app/api/webhook/[path]/route.ts
// Production webhook receiver — triggers workflow execution on incoming HTTP requests

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

type RouteParams = { params: Promise<{ path: string }> };

// Support all HTTP methods
async function handleWebhook(request: NextRequest, { params }: RouteParams) {
  try {
    const { path: webhookPath } = await params;

    if (!webhookPath) {
      return NextResponse.json(
        { error: 'Webhook path required' },
        { status: 400 }
      );
    }

    // Find the workflow that has a webhook node with this path
    // canvas_workflows.nodes is a JSONB array; we search for nodes
    // whose parameters.path matches the incoming webhookPath
    const { data: workflows, error } = await supabaseAdmin
      .from('canvas_workflows')
      .select('id, user_id, nodes, edges, is_active')
      .eq('is_active', true);

    if (error) {
      console.error('[webhook] DB query error:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }

    // Search through workflows for one with a matching webhook path
    let matchedWorkflow: any = null;
    let matchedNode: any = null;

    for (const wf of workflows || []) {
      const nodes = wf.nodes || [];
      for (const node of nodes) {
        const nodeName = (node.data?.nodeName || '').toLowerCase();
        if (!nodeName.includes('webhook')) continue;

        const params = node.data?.parameters || node.data?.params || {};
        if (params.path === webhookPath) {
          matchedWorkflow = wf;
          matchedNode = node;
          break;
        }
      }
      if (matchedWorkflow) break;
    }

    if (!matchedWorkflow || !matchedNode) {
      return NextResponse.json(
        { error: 'Webhook not found or workflow is inactive' },
        { status: 404 }
      );
    }

    // Extract request data
    const method = request.method;
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });

    const url = new URL(request.url);
    const query: Record<string, string> = {};
    url.searchParams.forEach((value, key) => {
      query[key] = value;
    });

    let body: any = null;
    if (['POST', 'PUT', 'PATCH'].includes(method)) {
      try {
        const contentType = request.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          body = await request.json();
        } else if (contentType.includes('form')) {
          const formData = await request.formData();
          body = Object.fromEntries(formData.entries());
        } else {
          body = await request.text();
        }
      } catch {
        body = null;
      }
    }

    // Build webhook event payload
    const webhookEvent = {
      timestamp: Date.now(),
      method,
      headers,
      query,
      body,
      path: webhookPath,
      workflowId: matchedWorkflow.id,
      nodeId: matchedNode.id,
    };

    // Store the webhook event for the workflow execution engine to pick up
    await supabaseAdmin
      .from('webhook_events')
      .insert({
        workflow_id: matchedWorkflow.id,
        user_id: matchedWorkflow.user_id,
        node_id: matchedNode.id,
        webhook_path: webhookPath,
        event_data: webhookEvent,
        status: 'pending',
      });

    // Check response mode from node parameters
    const responseMode = matchedNode.data?.parameters?.responseMode || 'onReceived';

    if (responseMode === 'onReceived') {
      const responseCode = matchedNode.data?.parameters?.responseCode || 200;
      const noResponseBody = matchedNode.data?.parameters?.options?.noResponseBody;
      const responseData = matchedNode.data?.parameters?.options?.responseData;

      if (noResponseBody) {
        return new NextResponse(null, { status: responseCode });
      }

      return NextResponse.json(
        { message: responseData || 'Workflow was started' },
        { status: responseCode }
      );
    }

    // For lastNode / responseNode modes, we return a simple ack for now
    // Full implementation would wait for workflow completion
    return NextResponse.json(
      { message: 'Workflow was started' },
      { status: 200 }
    );
  } catch (err) {
    console.error('[webhook] Unhandled error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export const GET = handleWebhook;
export const POST = handleWebhook;
export const PUT = handleWebhook;
export const PATCH = handleWebhook;
export const DELETE = handleWebhook;
export const HEAD = handleWebhook;
