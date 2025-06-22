// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { google } from 'googleapis';

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CALENDAR_CLIENT_ID,
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
  process.env.GOOGLE_CALENDAR_REDIRECT_URI
);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const userId = searchParams.get('state');
  const error = searchParams.get('error');
  try {


    // Check for OAuth error first
    if (error) {
      console.error('OAuth error:', error);
      return NextResponse.redirect(
        new URL(`/settings?error=${encodeURIComponent(error)}`, request.url)
      );
    }

    if (!code || !userId) {
      return NextResponse.redirect(
        new URL('/settings?error=invalid_request', request.url)
      );
    }

    // Exchange code for tokens
    const { tokens } = await oauth2Client.getToken({
      code,
      redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/calendar/callback`
    });

    console.log('Received tokens:', tokens);

    // Store tokens in database
    await query(
      `INSERT INTO api_connections (user_id, connection_status, service_type, access_token, refresh_token, expires_at, connection_error)
       VALUES ($1, $2, 'calendar', $3, $4, $5, $6)
       ON CONFLICT (user_id, service_type) 
       DO UPDATE SET 
         connection_status = EXCLUDED.connection_status,
         access_token = EXCLUDED.access_token,
         refresh_token = EXCLUDED.refresh_token,
         expires_at = EXCLUDED.expires_at,
         updated_at = NOW(),
         connection_error = EXCLUDED.connection_error
         `,
      [
        userId,
        'connected',
        tokens.access_token,
        tokens.refresh_token || null,
        tokens.expiry_date ? new Date(tokens.expiry_date * 1000) : null,
        null
      ]
    );

    return NextResponse.redirect(
      new URL('/dashboard/settings?calendar_connected=true&tab=connections', request.url)
    );
  } catch (error) {
    console.error('OAuth callback error:', error);

    const errorMessage = error instanceof Error ? error.message : 'calendar_connection_failed';
    await query(
      `INSERT INTO api_connections (user_id, service_type, connection_status, connection_error)
               VALUES ($1, 'calendar', $2, $3)
               ON CONFLICT (user_id, service_type) 
               DO UPDATE SET 
                 connection_status = EXCLUDED.connection_status,
                 updated_at = NOW()`,
      [
        userId,
        'error',
        errorMessage
      ]
    );
    return NextResponse.redirect(
      new URL(`/dashboard/s/settings?error=${encodeURIComponent(errorMessage)}`, request.url)
    );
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