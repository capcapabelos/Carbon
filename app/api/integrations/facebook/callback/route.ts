// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  try {

    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const state = searchParams.get('state'); // Contains user_id
    // console.log('SEARCH searchParams  : ', searchParams)

    if (!code || !state) {
      throw new Error('Invalid callback parameters');
    }

    // Exchange code for access token
    const response = await fetch(`https://graph.facebook.com/v12.0/oauth/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: process.env.FACEBOOK_APP_ID,
        client_secret: process.env.FACEBOOK_APP_SECRET,
        redirect_uri: process.env.FACEBOOK_REDIRECT_URI,
        code,
      }),
    });
    // console.log(state);
    // console.log(code);

    const resp = await response.json();

    // console.log(resp);

    const { access_token, expires_in } = resp;

    try {
      const result = await query(
        `INSERT INTO api_connections 
     (user_id, service_type, connection_status, access_token, last_used_at) 
     VALUES ($1, 'facebook', 'connected', $2, NOW())
     ON CONFLICT (user_id, service_type) 
     DO UPDATE SET 
       access_token = EXCLUDED.access_token,
       connection_status = EXCLUDED.connection_status,
       last_used_at = NOW()`,
        [state, access_token]
      );

      console.log('Update result:', result.rowCount, 'rows affected');
    } catch (error) {
      console.error('Database update failed:', error);
      throw error; // Or handle gracefully
    }
    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('facebook_connected', 'true');
    redirectUrl.searchParams.set('tab', 'connections');
    return NextResponse.redirect(redirectUrl.toString());
  } catch (error) {
    console.log(error);
    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('facebook_connected', 'false');
    redirectUrl.searchParams.set('tab', 'connections');
    redirectUrl.searchParams.set('error', 'facebook_connection_failed');
    return NextResponse.redirect(redirectUrl.toString());
  }
}

// Explicitly declare other unsupported methods
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}