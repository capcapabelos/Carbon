// app/api/integrations/gmail/callback/route.ts
/**
 * Gmail OAuth Callback v3.0
 *
 * v3.0: Uses oauth_callback=gmail for new wizard flow, redirects to /dashboard/integraciones
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { getGmailOAuthClient } from '@/lib/logger/google-auth';
import { google } from 'googleapis';

const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID;
const GMAIL_PUBSUB_TOPIC = process.env.GMAIL_PUBSUB_TOPIC;
const DASHBOARD_PATH = '/dashboard/integraciones';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const userId: string | null = searchParams.get('state');
  const errorFromGoogle = searchParams.get('error');

  const dashboardUrl = new URL(DASHBOARD_PATH, request.url);
  dashboardUrl.searchParams.set('oauth_callback', 'gmail');

  // 1. Error from Google
  if (errorFromGoogle) {
    console.error('Gmail OAuth error from Google redirect:', errorFromGoogle);
    if (userId) {
      await supabaseAdmin.from('api_connections').upsert({
        user_id: userId, service_type: 'gmail', connection_status: 'error',
        error: `OAuth error: ${errorFromGoogle}`, updated_at: new Date().toISOString(),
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

  try {
    const client = getGmailOAuthClient();

    // 2. Exchange code for tokens
    const { tokens } = await client.getToken({
      code,
      redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`,
    });
    client.setCredentials(tokens);

    // 3. Get user info
    const oauth2 = google.oauth2({ auth: client, version: 'v2' });
    const userInfo = await oauth2.userinfo.get();
    const userEmail = userInfo.data.email || null;

    // 4. Save credentials
    await supabaseAdmin.from('api_connections').upsert({
      user_id: userId, service_type: 'gmail', connection_status: 'connected',
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || null,
      expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      profile_email: userEmail,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,service_type' });

    // 5. Watch setup
    if (userEmail && tokens.access_token) {
      try {
        const gmail = google.gmail({ version: 'v1', auth: client });
        const topicName = `projects/${GCP_PROJECT_ID}/topics/${GMAIL_PUBSUB_TOPIC}`;
        const watchResponse = await gmail.users.watch({
          userId: 'me',
          requestBody: { topicName, labelIds: ['INBOX'] },
        });
        const historyId = watchResponse.data.historyId || '0';
        const expiration = watchResponse.data.expiration;

        await supabaseAdmin.from('gmail_watch_channels').upsert({
          user_id: userId, email_address: userEmail, history_id: historyId,
          expiration: expiration ? new Date(parseInt(expiration)).toISOString() : null,
          last_updated: new Date().toISOString(), watch_status: 'active',
        }, { onConflict: 'user_id' });
      } catch (watchError: any) {
        console.error('[Gmail Callback] Watch initialization failed:', watchError);
      }
    }

    // 6. Redirect
    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'gmail');
    return NextResponse.redirect(dashboardUrl);

  } catch (error) {
    console.error('Gmail OAuth callback error:', error);
    const errorMessage = error instanceof Error ? error.message : 'gmail_connection_failed';
    if (userId) {
      await supabaseAdmin.from('api_connections').upsert({
        user_id: userId, service_type: 'gmail', connection_status: 'error',
        error: errorMessage, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,service_type' });
    }
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('error', errorMessage);
    return NextResponse.redirect(dashboardUrl);
  }
}