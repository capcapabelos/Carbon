// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;

  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const state = searchParams.get('state'); // user_id

    if (!code || !state) {
      throw new Error('Invalid callback parameters');
    }

    // 1️⃣ Intercambia code por access_token
    const tokenResponse = await fetch(`https://graph.facebook.com/v12.0/oauth/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: process.env.FACEBOOK_APP_ID,
        client_secret: process.env.FACEBOOK_APP_SECRET,
        redirect_uri: process.env.INSTAGRAM_REDIRECT_URI,
        code,
      }),
    });

    const tokenData = await tokenResponse.json();
    const { access_token } = tokenData;

    if (!access_token) {
      throw new Error(`Failed to get access_token: ${JSON.stringify(tokenData)}`);
    }

    // 2️⃣ Llama a Graph API /me para obtener id y username de Instagram
    // ⚠️ Nota: Debes usar el Instagram Business Account ID asociado a la Página de Facebook
    const profileResponse = await fetch(`https://graph.facebook.com/v12.0/me?fields=id,username&access_token=${access_token}`);
    const profileData = await profileResponse.json();

    const { id, username } = profileData;

    console.log('Instagram profile data:', profileData);

    // 3️⃣ Guarda en la DB
    await query(
      `INSERT INTO api_connections 
       (user_id, service_type, connection_status, access_token, profile_id, profile_username, last_used_at) 
       VALUES ($1, 'instagram', 'connected', $2, $3, $4, NOW())
       ON CONFLICT (user_id, service_type) 
       DO UPDATE SET 
         access_token = EXCLUDED.access_token,
         profile_id = EXCLUDED.profile_id,
         profile_username = EXCLUDED.profile_username,
         connection_status = EXCLUDED.connection_status,
         last_used_at = NOW()`,
      [state, access_token, id || '', username || '']
    );

    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('instagram_connected', 'true');
    redirectUrl.searchParams.set('tab', 'connections');

    return NextResponse.redirect(redirectUrl.toString());

  } catch (error) {
    console.error('Instagram callback error:', error);

    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('instagram_connected', 'false');
    redirectUrl.searchParams.set('tab', 'connections');
    redirectUrl.searchParams.set('error', 'instagram_connection_failed');

    return NextResponse.redirect(redirectUrl.toString());
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}
