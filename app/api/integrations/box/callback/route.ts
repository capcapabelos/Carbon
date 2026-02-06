import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.BOX_CLIENT_ID) { throw new Error('Missing BOX_CLIENT_ID'); }
if (!process.env.BOX_CLIENT_SECRET) { throw new Error('Missing BOX_CLIENT_SECRET'); }

const BOX_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/box/callback`;
const BOX_TOKEN_ENDPOINT = 'https://api.box.com/oauth2/token';
const BOX_WEBHOOK_URL = 'https://api.box.com/2.0/webhooks';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const userId = searchParams.get('state');

  try {
    // 1. Manejo de errores de Box
    const errorFromBox = searchParams.get('error');
    if (errorFromBox) {
      const errorDescription = searchParams.get('error_description') || errorFromBox;
      return NextResponse.redirect(new URL(`/dashboard/integraciones?error=${encodeURIComponent(errorDescription)}`, request.url));
    }

    if (!code || !userId) {
      return NextResponse.redirect(new URL('/dashboard/integraciones?error=missing_auth_data', request.url));
    }

    // 2. Intercambio de código por Tokens
    const response = await fetch(BOX_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code,
        client_id: process.env.BOX_CLIENT_ID!,
        client_secret: process.env.BOX_CLIENT_SECRET!,
        redirect_uri: BOX_REDIRECT_URI,
      }).toString(),
    });

    const tokens = await response.json();
    if (!response.ok || !tokens.access_token) {
      throw new Error(tokens.error_description || tokens.error || 'Token exchange failed');
    }

    // 3. Obtener metadatos del usuario de Box
    let userInfo: Record<string, any> = {};
    try {
      const meResponse = await fetch('https://api.box.com/2.0/users/me', {
        headers: { 'Authorization': `Bearer ${tokens.access_token}` },
      });
      if (meResponse.ok) userInfo = await meResponse.json();
    } catch (e) { console.warn('Box user info fetch failed:', e); }

    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();

    // 4. Guardar conexión final en Supabase
    await supabaseAdmin
      .from('api_connections')
      .upsert({
        user_id: userId,
        service_type: 'box',
        connection_status: 'connected',
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || null,
        expires_at: expiresAt,
        metadata: {
          box_user_id: userInfo.id || null,
          box_user_name: userInfo.name || null,
          box_user_login: userInfo.login || null,
          token_type: tokens.token_type || 'bearer',
        },
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,service_type' });

    // 5. Suscripción automática a Webhooks V2 (Raíz id: '0')
    try {
      const webhookRes = await fetch(BOX_WEBHOOK_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          target: { id: '0', type: 'folder' },
          address: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/box/webhooks`,
          triggers: ['FILE.UPLOADED', 'FILE.CONTENT_MODIFIED']
        })
      });
      
      if (webhookRes.ok) {
        console.log(`✅ Webhook V2 activado para el usuario ${userId}`);
      } else {
        const errorText = await webhookRes.text();
        console.warn('⚠️ No se pudo crear el webhook (posiblemente ya existe):', errorText);
      }
    } catch (whError) {
      console.error('❌ Error silencioso en registro de webhook:', whError);
    }

    // 6. REDIRECCIÓN FINAL AL FRONTEND
    return NextResponse.redirect(new URL('/dashboard/integraciones?status=success&service=box', request.url));

  } catch (error) {
    console.error('Box OAuth Callback Error:', error);
    return NextResponse.redirect(new URL(`/dashboard/integraciones?status=error&message=connection_failed`, request.url));
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }