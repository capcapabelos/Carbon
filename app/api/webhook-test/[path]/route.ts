// app/api/webhook-test/[path]/route.ts
// Test webhook receiver — captures incoming requests for the "Listen for test event" UI
// Events are stored temporarily so the frontend can poll/SSE for them

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

type RouteParams = { params: Promise<{ path: string }> };

// In-memory store for test events (keyed by webhook path)
// In production this would use Redis or similar, but for MVP
// we use a simple Map + Supabase persistence
const testEventStore = new Map<string, any>();

async function handleTestWebhook(request: NextRequest, { params }: RouteParams) {
  try {
    const { path: webhookPath } = await params;

    if (!webhookPath) {
      return NextResponse.json(
        { error: 'Webhook path required' },
        { status: 400 }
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

    // Build event
    const webhookEvent = {
      timestamp: Date.now(),
      method,
      headers,
      query,
      body,
      path: webhookPath,
    };

    // Store in memory for polling
    testEventStore.set(webhookPath, webhookEvent);

    // Also persist to DB for cross-instance support
    await supabaseAdmin
      .from('webhook_test_events')
      .upsert(
        {
          webhook_path: webhookPath,
          event_data: webhookEvent,
          created_at: new Date().toISOString(),
        },
        { onConflict: 'webhook_path' }
      );

    return NextResponse.json({
      success: true,
      message: 'Test event received',
      event: webhookEvent,
    });
  } catch (err) {
    console.error('[webhook-test] Unhandled error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// GET also serves as the polling endpoint for the frontend
async function handleGetOrWebhook(request: NextRequest, routeParams: RouteParams) {
  const { path: webhookPath } = await routeParams.params;
  const url = new URL(request.url);
  const poll = url.searchParams.get('poll');

  // If ?poll=true, return the latest test event for this path
  if (poll === 'true') {
    // Check in-memory first
    const memEvent = testEventStore.get(webhookPath);
    if (memEvent) {
      // Clear after reading
      testEventStore.delete(webhookPath);
      return NextResponse.json({ event: memEvent });
    }

    // Fallback: check DB
    const { data } = await supabaseAdmin
      .from('webhook_test_events')
      .select('event_data')
      .eq('webhook_path', webhookPath)
      .single();

    if (data?.event_data) {
      // Clear after reading
      await supabaseAdmin
        .from('webhook_test_events')
        .delete()
        .eq('webhook_path', webhookPath);

      return NextResponse.json({ event: data.event_data });
    }

    return NextResponse.json({ event: null });
  }

  // Otherwise treat as a normal webhook GET request
  return handleTestWebhook(request, routeParams);
}

export const GET = handleGetOrWebhook;
export const POST = handleTestWebhook;
export const PUT = handleTestWebhook;
export const PATCH = handleTestWebhook;
export const DELETE = handleTestWebhook;
export const HEAD = handleTestWebhook;
