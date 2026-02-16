// app/api/integrations/calendar/callback/route.ts
/**
 * Google Calendar OAuth Callback v3.0
 *
 * v3.0: Uses oauth_callback=calendar for new wizard flow, redirects to /dashboard/integraciones
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { google } from 'googleapis';

const DASHBOARD_PATH = '/dashboard/integraciones';

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CALENDAR_CLIENT_ID,
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
  process.env.GOOGLE_CALENDAR_REDIRECT_URI,
);

export async function GET(request: Request) {
  let userId: string | null = null;
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  userId = searchParams.get('state');
  const errorFromGoogle = searchParams.get('error');

  const dashboardUrl = new URL(DASHBOARD_PATH, request.url);
  dashboardUrl.searchParams.set('oauth_callback', 'calendar');

  try {
    if (errorFromGoogle) {
      console.error('OAuth error from Google Calendar:', errorFromGoogle);
      if (userId) {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'calendar', connection_status: 'error',
          error: `OAuth error: ${errorFromGoogle}`,
          updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      }
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', errorFromGoogle);
      return NextResponse.redirect(dashboardUrl);
    }

    if (!code || !userId) {
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', 'missing_auth_data');
      return NextResponse.redirect(dashboardUrl);
    }

    // Exchange code for tokens
    const { tokens } = await oauth2Client.getToken({
      code,
      redirect_uri: process.env.GOOGLE_CALENDAR_REDIRECT_URI,
    });

    // Save connection
    await supabaseAdmin.from('api_connections').upsert({
      user_id: userId, service_type: 'calendar', connection_status: 'connected',
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || null,
      expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      error: null,
      updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
    }, { onConflict: 'user_id,service_type' });

    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'calendar');
    return NextResponse.redirect(dashboardUrl);

  } catch (error) {
    console.error('Google Calendar OAuth callback error:', error);
    const errorMessage = error instanceof Error ? error.message : 'calendar_connection_failed';
    if (userId) {
      try {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'calendar', connection_status: 'error',
          error: errorMessage, updated_at: new Date().toISOString(), created_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      } catch (dbError) {
        console.error('Failed to save error to DB:', dbError);
      }
    }
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('error', errorMessage);
    return NextResponse.redirect(dashboardUrl);
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }