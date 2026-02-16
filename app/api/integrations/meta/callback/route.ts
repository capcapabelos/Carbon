// app/api/integrations/meta/callback/route.ts
/**
 * Meta/Facebook OAuth Callback v3.0
 *
 * v3.0: Uses oauth_callback=meta for new wizard flow, redirects to /dashboard/integraciones
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

const DASHBOARD_PATH = '/dashboard/integraciones';

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  let userId: string | null = null;
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  userId = searchParams.get('state');
  const errorFromFacebook = searchParams.get('error');

  const dashboardUrl = new URL(DASHBOARD_PATH, baseUrl);
  dashboardUrl.searchParams.set('oauth_callback', 'meta');

  try {
    // 1. Error from Facebook
    if (errorFromFacebook) {
      console.error('Error reportado por Facebook:', errorFromFacebook);
      if (userId) {
        await supabaseAdmin.from('api_connections').upsert({
          user_id: userId, service_type: 'facebook', connection_status: 'error',
          error: `Facebook Error: ${errorFromFacebook}`, updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
      }
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', errorFromFacebook);
      return NextResponse.redirect(dashboardUrl);
    }

    if (!code || !userId) {
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('error', 'missing_params');
      return NextResponse.redirect(dashboardUrl);
    }

    // 2. Exchange code for token
    const tokenResponse = await fetch(
      `https://graph.facebook.com/v12.0/oauth/access_token?client_id=${process.env.FACEBOOK_APP_ID}&client_secret=${process.env.FACEBOOK_APP_SECRET}&redirect_uri=${process.env.FACEBOOK_REDIRECT_URI}&code=${code}`
    );
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok) {
      throw new Error(`Token error: ${tokenData.error?.message || 'Unknown'}`);
    }

    const { access_token, expires_in } = tokenData;
    const expiresAt = expires_in ? new Date(Date.now() + expires_in * 1000).toISOString() : null;

    // 3. Get pages
    const pagesResponse = await fetch(`https://graph.facebook.com/me/accounts?access_token=${access_token}`);
    const pagesData = await pagesResponse.json();

    if (!pagesData.data || pagesData.data.length === 0) {
      throw new Error('no_pages_found');
    }

    const page = pagesData.data[0];

    // 4. Save page
    await supabaseAdmin.from('meta_connected_pages').upsert({
      user_id: userId, page_id: page.id, page_name: page.name,
      access_token: page.access_token, updated_at: new Date().toISOString(),
    }, { onConflict: 'page_id' });

    // 5. Save connection
    await supabaseAdmin.from('api_connections').upsert({
      user_id: userId, service_type: 'facebook', connection_status: 'connected',
      access_token, expires_at: expiresAt, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,service_type' });

    // 6. Subscribe webhooks
    try {
      await fetch(
        `https://graph.facebook.com/${page.id}/subscribed_apps?subscribed_fields=feed,messages,comments&access_token=${page.access_token}`,
        { method: 'POST' },
      );
    } catch (subErr) {
      console.warn('[Meta Callback] Webhook subscription failed:', subErr);
    }

    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'meta');
    return NextResponse.redirect(dashboardUrl);

  } catch (error: any) {
    console.error('Meta/Facebook callback error:', error.message);
    if (userId) {
      await supabaseAdmin.from('api_connections').upsert({
        user_id: userId, service_type: 'facebook', connection_status: 'error',
        error: error.message, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,service_type' });
    }
    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('error', error.message || 'callback_failed');
    return NextResponse.redirect(dashboardUrl);
  }
}