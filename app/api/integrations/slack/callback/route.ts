// app/api/integrations/slack/callback/route.ts
/**
 * Slack OAuth Callback v3.0
 *
 * v3.0: Uses oauth_callback=slack for new wizard flow, redirects to /dashboard/integraciones
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.SLACK_CLIENT_ID) { throw new Error('Missing SLACK_CLIENT_ID'); }
if (!process.env.SLACK_CLIENT_SECRET) { throw new Error('Missing SLACK_CLIENT_SECRET'); }

const SLACK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/slack/callback`;
const SLACK_TOKEN_ENDPOINT = 'https://slack.com/api/oauth.v2.access';
const DASHBOARD_PATH = '/dashboard/integraciones';

export async function GET(request: Request) {
  let userId: string | null = null;
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  userId = searchParams.get('state');

  const dashboardUrl = new URL(DASHBOARD_PATH, request.url);
  dashboardUrl.searchParams.set('oauth_callback', 'slack');

  try {
    const errorFromSlack = searchParams.get('error');

    if (errorFromSlack) {
      console.error('Slack OAuth error:', errorFromSlack);
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', errorFromSlack);
      return NextResponse.redirect(dashboardUrl);
    }

    if (!code || !userId) {
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', 'missing_code_or_user_id');
      return NextResponse.redirect(dashboardUrl);
    }

    // 1. Exchange code for tokens
    const response = await fetch(SLACK_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.SLACK_CLIENT_ID!,
        client_secret: process.env.SLACK_CLIENT_SECRET!,
        code: code!,
        redirect_uri: SLACK_REDIRECT_URI,
      }).toString(),
    });

    const tokens = await response.json();

    if (!tokens.ok || !tokens.access_token || !tokens.team?.id) {
      console.error('Error exchanging Slack code:', tokens);
      throw new Error(tokens.error || 'Failed to exchange Slack code.');
    }

    // 2. Save to Supabase
    await supabaseAdmin.from('api_connections').upsert({
      user_id: userId, service_type: 'slack', connection_status: 'connected',
      access_token: tokens.access_token,
      slack_workspace_id: tokens.team.id,
      updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
    }, { onConflict: 'user_id,service_type' });

    // 3. Redirect
    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'slack');
    return NextResponse.redirect(dashboardUrl);

  } catch (error) {
    console.error('Slack OAuth callback error:', error);
    const errorMessage = error instanceof Error ? error.message : 'slack_connection_failed';
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('error', errorMessage);
    return NextResponse.redirect(dashboardUrl);
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }