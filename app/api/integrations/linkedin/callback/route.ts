// app/api/integrations/calendar/callback/route.ts
// (Asegúrate de que este sea el archivo real para el callback de Calendar,
// incluso si el comentario superior dice 'gmail/callback/route.ts')
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';


export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const error = searchParams.get('error');
  const errorDescription = searchParams.get('error_description');

  try {
    // Check for OAuth error first
    if (error) {
      console.error('LinkedIn OAuth error:', error, errorDescription);
      return NextResponse.redirect(
        new URL(`/dashboard/settings?error=${encodeURIComponent(errorDescription || error)}&tab=connections`, request.url)
      );
    }

    if (!code || !state) {
      console.warn('Missing code or state in LinkedIn callback');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=invalid_request&tab=connections', request.url)
      );
    }

    // Verify state matches what we stored
    const connection = await query(
      `SELECT user_id FROM api_connections 
       WHERE service_type = 'linkedin' AND user_id = $1`,
      [state]
    );

    if (!connection.rows.length) {
      console.warn('Invalid state parameter');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=invalid_state&tab=connections', request.url)
      );
    }

    const userId = connection.rows[0].user_id;

    // Exchange code for tokens
    const tokenResponse = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: process.env.LINKEDIN_REDIRECT_URI!,
        client_id: process.env.LINKEDIN_CLIENT_ID!,
        client_secret: process.env.LINKEDIN_CLIENT_SECRET!,
      }),
    });

    const tokens = await tokenResponse.json();

    console.log(tokens);

    if (!tokenResponse.ok) {
      throw new Error(tokens.error_description || 'Failed to get access token');
    }

    console.log('Received LinkedIn tokens:', tokens);

    // Store tokens in database
    await query(
      `INSERT INTO api_connections (user_id, connection_status, service_type, access_token, refresh_token, expires_at, error)
       VALUES ($1, $2, 'linkedin', $3, $4, $5, $6)
       ON CONFLICT (user_id, service_type)
       DO UPDATE SET
         connection_status = EXCLUDED.connection_status,
         access_token = EXCLUDED.access_token,
         refresh_token = EXCLUDED.refresh_token,
         expires_at = EXCLUDED.expires_at,
         updated_at = NOW(),
         error = EXCLUDED.error`,
      [
        userId,
        'connected',
        tokens.access_token,
        tokens.refresh_token || null,
        tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : null,
        null
      ]
    );

    return NextResponse.redirect(
      new URL('/dashboard/settings?linkedin_connected=true&tab=connections', request.url)
    );

  } catch (error) {
    console.error('LinkedIn OAuth callback error:', error);

    const errorMessage = error instanceof Error ? error.message : 'linkedin_connection_failed';

    // Try to get userId from state if available
    if (state) {
      try {
        const connection = await query(
          `SELECT user_id FROM api_connections 
           WHERE service_type = 'linkedin' AND user_id = $1`,
          [state]
        );

        if (connection.rows.length) {
          const userId = connection.rows[0].user_id;
          await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status, error)
             VALUES ($1, 'linkedin', $2, $3)
             ON CONFLICT (user_id, service_type)
             DO UPDATE SET
               connection_status = EXCLUDED.connection_status,
               error = EXCLUDED.error,
               updated_at = NOW()`,
            [userId, 'error', errorMessage]
          );
        }
      } catch (dbError) {
        console.error('Failed to update error state in database:', dbError);
      }
    }

    return NextResponse.redirect(
      new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
    );
  }
}

// Declarar explícitamente otros métodos no soportados
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}