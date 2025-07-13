// app/api/integrations/instagram/callback/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  const { searchParams } = new URL(request.url);

  // --- LÓGICA PARA LA VERIFICACIÓN DEL WEBHOOK (NO CAMBIA) ---
  const hubMode = searchParams.get('hub.mode');
  const hubChallenge = searchParams.get('hub.challenge');
  const hubVerifyToken = searchParams.get('hub.verify_token');

  if (hubMode && hubVerifyToken) {
    const VERIFY_TOKEN = 'HolA@12345'; // ¡Este debe ser EXACTAMENTE el que pusiste en Meta!

    if (hubMode === 'subscribe' && hubVerifyToken === VERIFY_TOKEN) {
      console.log('Webhook de Instagram verificado con éxito!');
      return new NextResponse(hubChallenge, { status: 200 });
    } else {
      console.error('Fallo en la verificación del webhook de Instagram: Token o modo incorrecto.');
      return new NextResponse('Verification token mismatch or incorrect mode', { status: 403 });
    }
  }
  // --- FIN LÓGICA PARA LA VERIFICACIÓN DEL WEBHOOK ---


  // --- LÓGICA PARA EL CALLBACK DE AUTENTICACIÓN OAuth (MIGRADA) ---
  const code = searchParams.get('code');
  const state = searchParams.get('state'); // user_id

  try {
    if (!code || !state) {
      throw new Error('Invalid callback parameters for OAuth');
    }

    // 1️⃣ Intercambia code por access_token (NO CAMBIA)
    const tokenResponse = await fetch(`https://graph.facebook.com/v12.0/oauth/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: process.env.FACEBOOK_APP_ID,
        client_secret: process.env.FACEBOOK_APP_SECRET,
        redirect_uri: process.env.INSTAGRAM_REDIRECT_URI, // Asegúrate de que esta variable de entorno sea correcta
        code,
      }),
    });

    const tokenData = await tokenResponse.json();
    const { access_token } = tokenData;

    if (!access_token) {
      throw new Error(`Failed to get access_token: ${JSON.stringify(tokenData)}`);
    }

    // 2️⃣ Guarda solo el token - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
    await supabaseAdmin
      .from('api_connections') // Tu tabla de conexiones API
      .upsert(
        {
          user_id: state, // 'state' es el userId
          service_type: 'instagram', // Asegúrate de que esta columna sea 'service_type' en tu DB
          connection_status: 'connected',
          access_token: access_token,
          last_used_at: new Date().toISOString(), // Actualiza la fecha de último uso
          updated_at: new Date().toISOString(), // Para actualizaciones
          created_at: new Date().toISOString(), // Para nuevas inserciones
        },
        {
          onConflict: 'user_id,service_type', // Columnas para detectar conflicto
        }
      )
      .select(); // Opcional: para obtener el registro insertado/actualizado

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

    // Si hay un error, intenta actualizar el estado de la conexión a 'error'
    if (state) { // 'state' es el userId
      try {
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: state,
              service_type: 'instagram',
              connection_status: 'error',
              error: error instanceof Error ? error.message : String(error),
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(), // Para nuevas inserciones si no existe
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      } catch (dbError) {
        console.error('Error al guardar el estado de error de Instagram en DB:', dbError);
      }
    }

    return NextResponse.redirect(redirectUrl.toString());
  }
}

// Tus funciones POST, PUT, DELETE existentes (NO CAMBIAN)
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}