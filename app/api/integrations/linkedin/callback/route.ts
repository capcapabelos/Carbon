// app/api/integrations/linkedin/callback/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL; // Tu URL base para las redirecciones
  let userId: string | null = null; // Declarar userId aquí para que esté disponible en el catch
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state'); // user_id
  const errorFromLinkedIn = searchParams.get('error');
  const errorDescription = searchParams.get('error_description');

  try {
    // Check for OAuth error first
    if (errorFromLinkedIn) {
      console.error('LinkedIn OAuth error:', errorFromLinkedIn, errorDescription);
      // Si hay un error, intenta actualizar el estado de la conexión a 'error'
      if (state) { // 'state' es el userId
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: state,
              service_type: 'linkedin',
              connection_status: 'error',
              error: `OAuth error from LinkedIn: ${errorDescription || errorFromLinkedIn}`,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(), // Para nuevas inserciones si no existe
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      }
      return NextResponse.redirect(
        new URL(`/dashboard/settings?error=${encodeURIComponent(errorDescription || errorFromLinkedIn)}&tab=connections`, baseUrl)
      );
    }

    if (!code || !state) {
      console.warn('Missing code or state in LinkedIn callback');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=invalid_request&tab=connections', baseUrl)
      );
    }

    // Verify state matches what we stored (Optional, but good practice for CSRF)
    // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()`
    const { data: connectionCheck, error: checkError } = await supabaseAdmin
      .from('api_connections')
      .select('user_id')
      .eq('service_type', 'linkedin')
      .eq('user_id', state) // 'state' es el userId
      .single();

    if (checkError && checkError.code !== 'PGRST116') { // PGRST116 = no rows found
      console.error('Error verifying state for LinkedIn connection:', checkError);
      throw new Error(`Failed to verify LinkedIn state: ${checkError.message}`);
    }
    if (!connectionCheck) { // Si no se encontró una conexión pre-existente con ese estado/userId
      console.warn('Invalid state parameter or no pending connection found for LinkedIn.');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=invalid_state&tab=connections', baseUrl)
      );
    }

    userId = connectionCheck.user_id; // Confirmamos el userId de la base de datos

    // Exchange code for tokens (NO CAMBIA)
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

    console.log('Received LinkedIn tokens:', tokens);

    if (!tokenResponse.ok) {
      throw new Error(tokens.error_description || 'Failed to get access token');
    }

    // Store tokens in database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'linkedin',
          connection_status: 'connected',
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token || null,
          expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null, // Guardar como ISO string
          error: null, // Limpiar errores previos
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(), // Para nuevas inserciones
        },
        {
          onConflict: 'user_id,service_type',
        }
      )
      .select(); // Opcional: para obtener el registro actualizado/insertado

    return NextResponse.redirect(
      new URL('/dashboard/settings?linkedin_connected=true&tab=connections', baseUrl)
    );

  } catch (error) {
    console.error('LinkedIn OAuth callback error (general catch):', error);

    const errorMessage = error instanceof Error ? error.message : 'linkedin_connection_failed';

    // Try to get userId from state if available (NO CAMBIA la lógica, solo la llamada a DB)
    if (state) { // 'state' es el userId
      try {
        // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()` y `upsert()`
        const { data: existingConnection, error: dbFetchError } = await supabaseAdmin
          .from('api_connections')
          .select('user_id')
          .eq('service_type', 'linkedin')
          .eq('user_id', state) // 'state' es el userId
          .single();

        if (dbFetchError && dbFetchError.code !== 'PGRST116') {
          console.error('Error checking existing connection for error update:', dbFetchError);
        }

        if (existingConnection) { // Si la conexión existe, la actualizamos
          await supabaseAdmin
            .from('api_connections')
            .upsert(
              {
                user_id: existingConnection.user_id,
                service_type: 'linkedin',
                connection_status: 'error',
                error: errorMessage,
                updated_at: new Date().toISOString(),
                created_at: new Date().toISOString(), // Para nuevas inserciones si no existe
              },
              {
                onConflict: 'user_id,service_type',
              }
            );
        } else {
          // Si no existe, insertamos un nuevo registro de error si el userId es válido
          await supabaseAdmin
            .from('api_connections')
            .upsert(
              {
                user_id: state,
                service_type: 'linkedin',
                connection_status: 'error',
                error: errorMessage,
                updated_at: new Date().toISOString(),
                created_at: new Date().toISOString(),
              },
              {
                onConflict: 'user_id,service_type',
              }
            );
        }
      } catch (dbError) {
        console.error('Failed to update error state in database for LinkedIn:', dbError);
      }
    }

    return NextResponse.redirect(
      new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, baseUrl)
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