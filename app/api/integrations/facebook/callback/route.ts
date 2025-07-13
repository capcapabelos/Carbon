// app/api/integrations/facebook/callback/route.ts
import { NextResponse } from 'next/server';
// ✅ Importamos el cliente de Supabase (el único que necesitamos ahora)
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que esta ruta sea correcta para tu supabaseAdmin

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL; // Tu URL base para las redirecciones
  let userId: string | null = null; // Declaramos userId/state aquí para que esté disponible en el catch
  const errorFromFacebook = new URL(request.url).searchParams.get('error'); // Para errores iniciales de Facebook
  
  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    userId = searchParams.get('state'); // user_id viene en el 'state'

    // --- Manejo de errores iniciales de Facebook ---
    if (errorFromFacebook) {
      console.error('Facebook OAuth error from Facebook redirect:', errorFromFacebook);
      if (userId) { // Si tenemos userId, intentamos guardar el estado de error
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: userId,
              service_type: 'facebook',
              connection_status: 'error',
              error: `OAuth error from Facebook: ${errorFromFacebook}`,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(), // Para nuevas inserciones si no existía
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      }
      return NextResponse.redirect(
        new URL(`/dashboard/settings?error=${encodeURIComponent(errorFromFacebook)}&tab=connections`, baseUrl)
      );
    }

    // --- Verificación de parámetros esenciales ---
    if (!code || !userId) {
      console.warn('Missing code or userId in Facebook callback. userId:', userId, 'code:', code);
      // Redirigir con error genérico si faltan parámetros esenciales
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=invalid_request&tab=connections', baseUrl)
      );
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
        redirect_uri: process.env.FACEBOOK_REDIRECT_URI, // Asegúrate de que esta variable de entorno es correcta
        code,
      }),
    });

    const tokenData = await tokenResponse.json();
    const { access_token, expires_in } = tokenData; // Facebook también devuelve expires_in

    if (!access_token) {
      throw new Error(`Failed to get access_token from Facebook: ${JSON.stringify(tokenData.error?.message || tokenData)}`);
    }

    // Calcular expires_at si viene expires_in (segundos)
    const expiresAt = expires_in ? new Date(Date.now() + expires_in * 1000).toISOString() : null;


    // 2️⃣ Llama a /me para conseguir email y name (solo si tienes los scopes adecuados)
    let profileEmail: string | null = null;
    let profileName: string | null = null;
    try {
      const profileResponse = await fetch(`https://graph.facebook.com/me?fields=id,name,email&access_token=${access_token}`);
      if (!profileResponse.ok) {
        const errorDetail = await profileResponse.json();
        console.warn('Facebook profile fetch failed, continuing without profile data:', errorDetail);
      } else {
        const profileData = await profileResponse.json();
        profileEmail = profileData.email || null;
        profileName = profileData.name || null;
        console.log('Facebook profile data:', profileData);
      }
    } catch (profileError) {
      console.error('Error fetching Facebook profile data:', profileError);
      // Continuamos aunque no tengamos el perfil completo
    }


    // 3️⃣ Guarda o actualiza la conexión en la base de datos (api_connections)
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'facebook',
          connection_status: 'connected',
          access_token: access_token,
          expires_at: expiresAt, // Guardamos la fecha de expiración
          profile_email: profileEmail,
          profile_name: profileName,
          last_used_at: new Date().toISOString(), // Actualiza la fecha de último uso
          updated_at: new Date().toISOString(), // Para actualizaciones
          created_at: new Date().toISOString(), // Para nuevas inserciones
        },
        {
          onConflict: 'user_id,service_type', // Clave primaria compuesta para el conflicto
        }
      )
      .select(); // Opcional: para obtener el registro actualizado/insertado

    // Redirección final de éxito
    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('facebook_connected', 'true');
    redirectUrl.searchParams.set('tab', 'connections');

    return NextResponse.redirect(redirectUrl.toString());

  } catch (error) {
    console.error('Facebook OAuth callback error (general catch):', error);

    const errorMessage = error instanceof Error ? error.message : 'facebook_connection_failed';

    // Intenta guardar el error en la base de datos si tenemos el userId
    if (userId) { 
      try {
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: userId,
              service_type: 'facebook',
              connection_status: 'error',
              error: errorMessage,
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(), // Para nuevas inserciones si no existe
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      } catch (dbError) {
        console.error('Failed to save error to database during Facebook callback:', dbError);
      }
    }

    // Redirección final de error
    return NextResponse.redirect(
      new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, baseUrl)
    );
  }
}

// Bloquea otros métodos explícitamente si no se usan
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}