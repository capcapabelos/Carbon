// app/api/integrations/gmail/callback/route.ts  (renómbralo a instagram si aplica)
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

    // 2️⃣ Guarda solo el token
    await query(
      `INSERT INTO api_connections 
       (user_id, service_type, connection_status, access_token, last_used_at) 
       VALUES ($1, 'instagram', 'connected', $2, NOW())
       ON CONFLICT (user_id, service_type) 
       DO UPDATE SET 
         access_token = EXCLUDED.access_token,
         connection_status = EXCLUDED.connection_status,
         last_used_at = NOW()`,
      [state, access_token]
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
