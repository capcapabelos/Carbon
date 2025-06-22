// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getOAuthClient } from '@/lib/google-auth';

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
        new URL(`/settings?error=${encodeURIComponent(error)}`, request.url)
      );
    }

    if (!code || !userId) {
      return NextResponse.redirect(
        new URL('/settings?error=invalid_request', request.url)
      );
    }

    const client = getOAuthClient();

    // Exchange code for tokens
    const { tokens } = await client.getToken({
      code,
      redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`
    });

    console.log('Received tokens:', tokens);

    // Store tokens in database
    await query(
      `INSERT INTO api_connections (user_id, service_type, connection_status, access_token, refresh_token, expires_at)
       VALUES ($1, 'gmail', 'connected', $2, $3, $4)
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
      new URL('/dashboard/settings?gmail_connected=true&tab=connections', request.url)
    );
  } catch (error) {
    console.error('OAuth callback error:', error);
    
    const errorMessage = error instanceof Error ? error.message : 'gmail_connection_failed';
    return NextResponse.redirect(
      new URL(`/settings?error=${encodeURIComponent(errorMessage)}`, request.url)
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