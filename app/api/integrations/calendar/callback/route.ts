// app/api/integrations/calendar/callback/route.ts
// (Asegúrate de que este sea el archivo real para el callback de Calendar,
// incluso si el comentario superior dice 'gmail/callback/route.ts')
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
  const error = searchParams.get('error'); // Captura el error de la URL si existe

  try {
    // Check for OAuth error first (from Google's redirect)
    if (error) {
      console.error('OAuth error from Google redirect:', error);
      // Redirige con el mensaje de error para el frontend
      return NextResponse.redirect(
        new URL(`/dashboard/settings?error=${encodeURIComponent(error)}&tab=connections`, request.url)
      );
    }

    if (!code || !userId) {
      console.warn('Missing code or userId in calendar callback');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=invalid_request&tab=connections', request.url)
      );
    }

    // Exchange code for tokens
    const { tokens } = await oauth2Client.getToken({
      code,
      redirect_uri: process.env.GOOGLE_CALENDAR_REDIRECT_URI // Usa la variable de entorno directamente
    });

    console.log('Received tokens for Calendar:', tokens);

    // Store tokens in database (for successful connection)
    await query(
      `INSERT INTO api_connections (user_id, connection_status, service_type, access_token, refresh_token, expires_at, error)
               VALUES ($1, $2, 'calendar', $3, $4, $5, $6)
               ON CONFLICT (user_id, service_type)
               DO UPDATE SET
                 connection_status = EXCLUDED.connection_status,
                 access_token = EXCLUDED.access_token,
                 refresh_token = EXCLUDED.refresh_token,
                 expires_at = EXCLUDED.expires_at,
                 updated_at = NOW(),
                 error = EXCLUDED.error -- <-- CORREGIDO AQUÍ: de connection_error a error
               `,
      [
        userId,
        'connected',
        tokens.access_token,
        tokens.refresh_token || null, // refresh_token puede ser null
        tokens.expiry_date ? new Date(tokens.expiry_date) : null, // expiry_date ya suele ser en ms, no necesita * 1000
        null // No hay error en una conexión exitosa
      ]
    );

    // Redirige a la página de settings con el estado de conexión exitosa
    return NextResponse.redirect(
      new URL('/dashboard/settings?calendar_connected=true&tab=connections', request.url)
    );
  } catch (error) {
    console.error('OAuth callback error for Calendar:', error);

    const errorMessage = error instanceof Error ? error.message : 'calendar_connection_failed';

    // Guardar estado de error en la base de datos (en caso de fallo en el callback)
    // Asegúrate de que userId no sea null/undefined aquí en caso de que el error ocurra antes de obtenerlo.
    if (userId) { // Solo intenta guardar el error si tenemos un userId
        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status, error)
                     VALUES ($1, 'calendar', $2, $3)
                     ON CONFLICT (user_id, service_type)
                     DO UPDATE SET
                       connection_status = EXCLUDED.connection_status,
                       error = EXCLUDED.error, -- <-- CORREGIDO AQUÍ: de connection_error a error
                       updated_at = NOW()`,
            [
                userId,
                'error',
                errorMessage
            ]
        );
    }

    // Redirige a la página de settings con el mensaje de error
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