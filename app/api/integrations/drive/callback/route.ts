// app/api/integrations/drive/callback/route.ts
/**
 * Google Drive OAuth Callback v2.2
 *
 * v2.2: Added tab=connections to all redirects so client-side useEffect detects callback
 * v2.1: Redirect to /dashboard/integraciones with ?status=success&service=drive
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { google } from 'googleapis';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';

if (!process.env.NEXT_PUBLIC_BASE_URL) throw new Error('Missing NEXT_PUBLIC_BASE_URL');
if (!process.env.GOOGLE_DRIVE_CLIENT_ID || !process.env.GOOGLE_DRIVE_CLIENT_SECRET) {
  throw new Error('Missing GOOGLE_DRIVE_CLIENT_ID or GOOGLE_DRIVE_CLIENT_SECRET.');
}

const REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/drive/callback`;
const DASHBOARD_PATH = '/dashboard/integraciones';

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_DRIVE_CLIENT_ID,
  process.env.GOOGLE_DRIVE_CLIENT_SECRET,
  REDIRECT_URI,
);

async function dispatchDiscoveryJob(userId: string): Promise<void> {
  try {
    const queue = new Queue('drive-polling', {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 50, removeOnFail: 20,
        attempts: 3, backoff: { type: 'exponential', delay: 5000 },
      },
    });
    await queue.add(`drive-discovery-${userId}`, {
      userId, jobType: 'discovery', serviceType: 'drive',
      triggeredAt: new Date().toISOString(),
    }, { jobId: `drive-discovery-${userId}-${Date.now()}`, priority: 1 });
    console.log(`[Drive Callback] 📤 Discovery job dispatched for ${userId}`);
    await queue.close();
  } catch (err: any) {
    console.warn('[Drive Callback] Failed to dispatch discovery:', err.message);
  }
}

export async function GET(request: Request) {
  let userId: string | null = null;

  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    userId = searchParams.get('state');
    const errorFromGoogle = searchParams.get('error');
    const dashboardUrl = new URL(DASHBOARD_PATH, request.url);

    // ✅ FIX: Always include tab=connections so the client-side effect processes the callback
    dashboardUrl.searchParams.set('tab', 'connections');

    // ── Handle Google OAuth error ──
    if (errorFromGoogle) {
      console.error('[Drive Callback] OAuth error:', errorFromGoogle);
      if (userId) {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'drive', connection_status: 'error',
          error: `OAuth error: ${errorFromGoogle}`,
          updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      }
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('service', 'drive');
      dashboardUrl.searchParams.set('error', errorFromGoogle);
      return NextResponse.redirect(dashboardUrl);
    }

    if (!code || !userId) {
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', 'missing_auth_data');
      return NextResponse.redirect(dashboardUrl);
    }

    // ── Token exchange ──
    const { tokens } = await oauth2Client.getToken(code);

    // ── Save connection ──
    await supabaseAdmin.from('api_connections').upsert({
      user_id: userId, service_type: 'drive', connection_status: 'connected',
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || null,
      expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      data: { discovery_status: 'pending', connected_at: new Date().toISOString() },
      updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
    }, { onConflict: 'user_id,service_type' });

    console.log(`[Drive Callback] ✅ Connected for ${userId}`);

    // ── Dispatch discovery ──
    await dispatchDiscoveryJob(userId);

    // ── Redirect to integraciones ──
    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'drive');
    return NextResponse.redirect(dashboardUrl);

  } catch (error) {
    console.error('[Drive Callback] Unexpected error:', error);
    const errorMessage = error instanceof Error ? error.message : 'unknown_error';
    if (userId) {
      try {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'drive', connection_status: 'error',
          error: errorMessage, updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      } catch { /**/ }
    }
    const dashboardUrl = new URL(DASHBOARD_PATH, request.url);
    dashboardUrl.searchParams.set('tab', 'connections');
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('service', 'drive');
    dashboardUrl.searchParams.set('error', errorMessage);
    return NextResponse.redirect(dashboardUrl);
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }