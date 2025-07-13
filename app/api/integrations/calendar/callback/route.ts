// app/api/integrations/calendar/callback/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

import { google } from 'googleapis';

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CALENDAR_CLIENT_ID,
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
  process.env.GOOGLE_CALENDAR_REDIRECT_URI
);

export async function GET(request: Request) {
  let userId: string | null = null; // Declarar userId aquí para que esté disponible en el catch
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  userId = searchParams.get('state'); // user_id
  const errorFromGoogle = searchParams.get('error'); // Captura el error de la URL si existe

  try {
    // Check for OAuth error first (from Google's redirect)
    if (errorFromGoogle) {
      console.error('OAuth error from Google Calendar redirect:', errorFromGoogle);
      if (userId) { // Si tenemos userId, intentamos guardar el estado de error
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: userId,
              service_type: 'calendar',
              connection_status: 'error',
              error: `OAuth error from Google Calendar: ${errorFromGoogle}`,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(), // Para nuevas inserciones si no existía
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      }
      return NextResponse.redirect(
        new URL(`/dashboard/settings?error=${encodeURIComponent(errorFromGoogle)}&tab=connections`, request.url)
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

    // Store tokens in database (for successful connection) - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'calendar',
          connection_status: 'connected',
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token || null,
          expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null, // expiry_date ya suele ser en ms
          error: null, // No hay error en una conexión exitosa
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(), // Para nuevas inserciones
        },
        {
          onConflict: 'user_id,service_type',
        }
      );

    // Redirige a la página de settings con el estado de conexión exitosa
    return NextResponse.redirect(
      new URL('/dashboard/settings?calendar_connected=true&tab=connections', request.url)
    );
  } catch (error) {
    console.error('Google Calendar OAuth callback error (general catch):', error);

    const errorMessage = error instanceof Error ? error.message : 'calendar_connection_failed';

    // Guardar estado de error en la base de datos (en caso de fallo en el callback)
    if (userId) { // Solo intenta guardar el error si tenemos un userId
      try {
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: userId,
              service_type: 'calendar',
              connection_status: 'error',
              error: errorMessage,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      } catch (dbError) {
        console.error('Failed to save error to database during Calendar callback:', dbError);
      }
    }

    // Redirige a la página de settings con el mensaje de error
    return NextResponse.redirect(
      new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
    );
  }
}

// Declarar explícitamente otros métodos no soportados (NO CAMBIAN)
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}