// app/api/integrations/box/callback/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.BOX_CLIENT_ID) { throw new Error('Missing BOX_CLIENT_ID'); }
if (!process.env.BOX_CLIENT_SECRET) { throw new Error('Missing BOX_CLIENT_SECRET'); }

const BOX_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/box/callback`;
const BOX_TOKEN_ENDPOINT = 'https://api.box.com/oauth2/token';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const userId = searchParams.get('state');

  // ✅ Redirect back to integraciones with oauth_callback params
  // This will be detected by IntegracionesClient to resume the wizard
  const dashboardUrl = new URL('/dashboard/integraciones', request.url);
  dashboardUrl.searchParams.set('oauth_callback', 'box');

  try {
    // 1. Error de Box
    const errorFromBox = searchParams.get('error');
    if (errorFromBox) {
      const errorDescription = searchParams.get('error_description') || errorFromBox;
      console.error(`[Box Callback] OAuth error: ${errorDescription}`);
      if (userId) {
        await supabaseAdmin
          .from('api_connections')
          .upsert({
            user_id: userId,
            service_type: 'box',
            connection_status: 'error',
            error: `OAuth error: ${errorDescription}`,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'user_id,service_type' });
      }
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('message', errorDescription);
      return NextResponse.redirect(dashboardUrl);
    }

    // 2. Validar parámetros
    if (!code || !userId) {
      console.error('[Box Callback] Missing code or state');
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('message', 'missing_auth_data');
      return NextResponse.redirect(dashboardUrl);
    }

    // 3. Intercambio de código por tokens
    const tokenResponse = await fetch(BOX_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: process.env.BOX_CLIENT_ID!,
        client_secret: process.env.BOX_CLIENT_SECRET!,
        redirect_uri: BOX_REDIRECT_URI,
      }).toString(),
    });

    const tokens = await tokenResponse.json();

    if (!tokenResponse.ok || !tokens.access_token) {
      const errMsg = tokens.error_description || tokens.error || 'Token exchange failed';
      console.error(`[Box Callback] Token exchange failed:`, errMsg);

      await supabaseAdmin
        .from('api_connections')
        .update({
          connection_status: 'error',
          error: errMsg,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', userId)
        .eq('service_type', 'box');

      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('message', errMsg);
      return NextResponse.redirect(dashboardUrl);
    }

    // 4. Obtener info del usuario de Box
    let userInfo: Record<string, any> = {};
    try {
      const meResponse = await fetch('https://api.box.com/2.0/users/me', {
        headers: { 'Authorization': `Bearer ${tokens.access_token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (meResponse.ok) {
        userInfo = await meResponse.json();
      }
    } catch (e) {
      console.warn('[Box Callback] User info fetch failed (non-blocking):', e);
    }

    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();

    // 5. Guardar conexión en Supabase
    const { error: upsertError } = await supabaseAdmin
      .from('api_connections')
      .upsert({
        user_id: userId,
        service_type: 'box',
        connection_status: 'connected',
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || null,
        expires_at: expiresAt,
        profile_name: userInfo.name || null,
        profile_email: userInfo.login || null,
        data: {
          box_user_id: userInfo.id || null,
          box_user_name: userInfo.name || null,
          box_user_login: userInfo.login || null,
          token_type: tokens.token_type || 'bearer',
        },
        error: null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,service_type' });

    if (upsertError) {
      console.error('[Box Callback] DB upsert failed:', upsertError);
      dashboardUrl.searchParams.set('status', 'error');
      dashboardUrl.searchParams.set('message', 'connection_save_failed');
      return NextResponse.redirect(dashboardUrl);
    }

    console.log(`✅ [Box Callback] Connected for user ${userId} (Box: ${userInfo.login || 'unknown'})`);

    // 6. Redirección final — back to wizard at connection step
    dashboardUrl.searchParams.set('status', 'success');
    dashboardUrl.searchParams.set('service', 'box');
    return NextResponse.redirect(dashboardUrl);

  } catch (error) {
    console.error('[Box Callback] Unexpected error:', error);

    if (userId) {
      try {
        await supabaseAdmin
          .from('api_connections')
          .update({
            connection_status: 'error',
            error: error instanceof Error ? error.message : 'Unknown error',
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', userId)
          .eq('service_type', 'box');
      } catch {
        // No fallar si esto también falla
      }
    }

    dashboardUrl.searchParams.set('status', 'error');
    dashboardUrl.searchParams.set('message', 'connection_failed');
    return NextResponse.redirect(dashboardUrl);
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}