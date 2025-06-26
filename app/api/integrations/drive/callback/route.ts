// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

import { google } from 'googleapis';

const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_DRIVE_CLIENT_ID,
    process.env.GOOGLE_DRIVE_CLIENT_SECRET,
    process.env.GOOGLE_DRIVE_REDIRECT_URI
);

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const userId = searchParams.get('state');
    const error = searchParams.get('error');

    // Check for OAuth error first
    if (error) {
      console.error('OAuth error:', error);
      return NextResponse.redirect(
        new URL('/dashboard/settings?drive_connected=true&tab=connections', request.url)
      );
    }

    if (!code || !userId) {
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=invalid_request&tab=connections', request.url)
      );
    }

    console.log(code);
    console.log(userId);


    // Exchange code for tokens
    const { tokens } = await oauth2Client.getToken(code);

    console.log('Received tokens:', tokens);

    // Store tokens in database
    await query(
      `INSERT INTO api_connections (user_id, service_type, connection_status, access_token, refresh_token, expires_at)
       VALUES ($1, 'drive','connected', $2, $3, $4)
       ON CONFLICT (user_id, service_type) 
       DO UPDATE SET 
         access_token = EXCLUDED.access_token,
         refresh_token = EXCLUDED.refresh_token,
         connection_status = EXCLUDED.connection_status,
         expires_at = EXCLUDED.expires_at,
         updated_at = NOW()`,
      [
        userId,
        tokens.access_token,
        tokens.refresh_token || null,
        tokens.expiry_date ? new Date(tokens.expiry_date * 1000) : null
      ]
    );

    return NextResponse.redirect(
      new URL('/dashboard/settings?drive_connected=true&tab=connections', request.url)
    );
  } catch (error) {
    console.error('OAuth callback error:', error);

    const errorMessage = error instanceof Error ? error.message : 'drive_connection_failed';
    return NextResponse.redirect(
      new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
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