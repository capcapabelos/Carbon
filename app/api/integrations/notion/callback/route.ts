// app/api/integrations/notion/callback/route.ts
/**
 * Notion OAuth Callback v2.2
 *
 * v2.2: Added tab=connections to all redirects so client-side useEffect detects callback
 * v2.1: Redirect to /dashboard/integraciones with ?status=success&service=notion
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';

const REDIRECT_URI_NOTION_CALLBACK = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI;

if (!REDIRECT_URI_NOTION_CALLBACK) {
  throw new Error('Missing NEXT_PUBLIC_NOTION_REDIRECT_URI environment variable.');
}

/** Where to redirect after OAuth — must match where IntegracionesClient lives */
const DASHBOARD_PATH = '/dashboard/integraciones';

async function dispatchDiscoveryJob(userId: string): Promise<void> {
  try {
    const queue = new Queue('notion-polling', {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 50, removeOnFail: 20,
        attempts: 3, backoff: { type: 'exponential', delay: 5000 },
      },
    });
    await queue.add(`notion-discovery-${userId}`, {
      userId, jobType: 'discovery', serviceType: 'notion',
      triggeredAt: new Date().toISOString(),
    }, { jobId: `notion-discovery-${userId}-${Date.now()}`, priority: 1 });
    console.log(`[Notion Callback] 📤 Discovery job dispatched for ${userId}`);
    await queue.close();
  } catch (err: any) {
    console.warn(`[Notion Callback] Failed to dispatch discovery:`, err.message);
  }
}

export async function GET(request: Request) {
  let userId: string | null = null;

  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    userId = searchParams.get('state');
    const errorFromNotion = searchParams.get('error');
    const errorDescription = searchParams.get('error_description');

    const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
    const CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;

    if (!CLIENT_ID || !CLIENT_SECRET) {
      throw new Error('Missing Notion client credentials.');
    }

    const dashboardUrl = new URL(DASHBOARD_PATH, request.url);

    // ✅ FIX: Always include tab=connections so the client-side effect processes the callback
    dashboardUrl.searchParams.set('tab', 'connections');

    // ── Handle OAuth error ──
    if (errorFromNotion) {
      console.error('[Notion Callback] OAuth error:', errorFromNotion, errorDescription);
      if (userId) {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'notion', connection_status: 'error',
          error: `OAuth error: ${errorDescription || errorFromNotion}`,
          updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      }
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('service', 'notion');
      dashboardUrl.searchParams.set('error', errorDescription || errorFromNotion);
      return NextResponse.redirect(dashboardUrl);
    }

    if (!code || !userId) {
      console.error('[Notion Callback] Missing code or state.');
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', 'missing_auth_data');
      return NextResponse.redirect(dashboardUrl);
    }

    // ── Token exchange ──
    const response = await fetch('https://api.notion.com/v1/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
      },
      body: JSON.stringify({
        grant_type: 'authorization_code', code,
        redirect_uri: REDIRECT_URI_NOTION_CALLBACK,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      const apiError = data.error_description || data.error || 'Unknown Notion API error';
      console.error('[Notion Callback] Token exchange failed:', apiError);
      if (userId) {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'notion', connection_status: 'error',
          error: `Token exchange failed: ${apiError}`,
          updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      }
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('service', 'notion');
      dashboardUrl.searchParams.set('error', apiError);
      return NextResponse.redirect(dashboardUrl);
    }

    const { access_token, workspace_id, workspace_name, bot_id } = data;

    // ── Save connection ──
    await supabaseAdmin.from('api_connections').upsert({
      user_id: userId, service_type: 'notion', connection_status: 'connected',
      access_token, refresh_token: null, expires_at: null,
      workspace_id, workspace_name, bot_id,
      data: { discovery_status: 'pending', connected_at: new Date().toISOString() },
      updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
    }, { onConflict: 'user_id,service_type' });

    console.log(`[Notion Callback] ✅ Connected: ${workspace_name} (${workspace_id})`);

    // ── Dispatch discovery ──
    await dispatchDiscoveryJob(userId);

    // ── Redirect to integraciones ──
    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'notion');
    return NextResponse.redirect(dashboardUrl);

  } catch (error) {
    console.error('[Notion Callback] Unexpected error:', error);
    const errorMessage = error instanceof Error ? error.message : 'unknown_error';
    if (userId) {
      try {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'notion', connection_status: 'error',
          error: errorMessage, updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      } catch { /**/ }
    }
    const dashboardUrl = new URL(DASHBOARD_PATH, request.url);
    dashboardUrl.searchParams.set('tab', 'connections');
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('service', 'notion');
    dashboardUrl.searchParams.set('error', errorMessage);
    return NextResponse.redirect(dashboardUrl);
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }