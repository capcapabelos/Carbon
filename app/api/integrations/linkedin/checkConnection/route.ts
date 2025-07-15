// app/api/integrations/linkedin/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // Tu cliente de Supabase
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Tu función para refrescar tokens

// NOTA IMPORTANTE:
// Si LinkedIn NO proporciona un refresh_token en tu flujo OAuth,
// el token de acceso actual (expires_at: 2025-09-11) funcionará hasta su expiración.
// Después de esa fecha, el usuario deberá volver a conectar su cuenta de LinkedIn,
// ya que no habrá un refresh_token para obtener uno nuevo automáticamente.
// Si LinkedIn SÍ proporciona un refresh_token y no lo estás guardando,
// deberías revisar tu flujo OAuth de LinkedIn para almacenarlo.

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener los tokens de LinkedIn del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at')
      .eq('user_id', userId)
      .eq('service_type', 'linkedin')
      .single();

    if (fetchError || !connectionData) {
      console.error(`LinkedIn connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No LinkedIn connection found for this user." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at } = connectionData;

    // ⭐ CAMBIO QUIRÚRGICO #1:
    // Solo verificar que el access_token exista. Si LinkedIn no proporciona refresh_token,
    // la conexión puede ser válida mientras el access_token lo sea.
    if (!access_token) {
      return NextResponse.json({ status: "error", message: "LinkedIn access token is missing in DB." }, { status: 200 });
    }

    // 2. Comprobar si el token necesita ser refrescado
    // ⭐ CAMBIO QUIRÚRGICO #2:
    // La lógica de refresco solo se ejecutará si EXISTE un refresh_token.
    // Esto evita errores si la columna refresh_token está NULL en la DB.
    const now = Date.now();
    const expiryTime = expires_at ? new Date(expires_at).getTime() : 0;
    const FIVE_MINUTES_IN_MS = 5 * 60 * 1000;
    const needsRefresh = refresh_token && (!expires_at || (expiryTime - now < FIVE_MINUTES_IN_MS));

    if (needsRefresh) {
      console.log(`[LinkedIn Check] Token for user ${userId} needs refresh. Attempting...`);
      try {
        // Asegúrate de que refreshAccessToken pueda manejar 'linkedin' y sus credenciales
        const refreshed = await refreshAccessToken('linkedin', refresh_token as string); // refresh_token como string
        access_token = refreshed.accessToken;
        expires_at = refreshed.expiresAt.toISOString();

        // Actualizar Supabase con el nuevo access_token y expires_at
        await db.collection('api_connections').doc(`${userId}_linkedin`).update({
          access_token: access_token,
          expires_at: expires_at,
          connection_status: 'connected',
          updated_at: new Date().toISOString(),
          error: null, // Limpiar errores previos
        });
        console.log(`[LinkedIn Check] Token for user ${userId} refreshed successfully.`);
      } catch (refreshError: any) {
        console.error(`[LinkedIn Check] Failed to refresh LinkedIn token for user ${userId}:`, refreshError.message);
        await db.collection('api_connections').doc(`${userId}_linkedin`).update({
          access_token: null, // Si falla el refresco, invalidar el access_token también
          expires_at: null,
          connection_status: 'error',
          error: `Refresh failed: ${refreshError.message}`,
          updated_at: new Date().toISOString(),
        });
        return NextResponse.json({ status: "error", message: `Error al refrescar token de LinkedIn: ${refreshError.message}. Por favor, intenta reconectar tu cuenta de LinkedIn.` }, { status: 200 });
      }
    } else if (!refresh_token && expires_at && new Date(expires_at).getTime() < now) {
      // Si no hay refresh_token y el access_token ha expirado, marcamos como desconectado
      console.warn(`[LinkedIn Check] Access token for user ${userId} is expired and no refresh token available. Marking as disconnected.`);
       await db.collection('api_connections').doc(`${userId}_linkedin`).update({
          access_token: null,
          expires_at: null,
          connection_status: 'disconnected',
          error: 'Access token expired and no refresh token to renew.',
          updated_at: new Date().toISOString(),
        });
       return NextResponse.json({ status: "error", message: `Tu conexión con LinkedIn ha expirado. Por favor, intenta reconectar tu cuenta de LinkedIn.` }, { status: 200 });
    }


    // 3. Realizar una llamada simple a la API de LinkedIn para verificar el token
    // Obtener el perfil del usuario autenticado.
    const linkedinApiUrl = `https://api.linkedin.com/v2/userinfo`;

    const response = await fetch(linkedinApiUrl, {
      headers: {
        'Authorization': `Bearer ${access_token}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`LinkedIn API error (${response.status}) for user ${userId}:`, errorData);
      // Si la API de LinkedIn devuelve un error, actualizamos el estado en Supabase.
      await db.collection('api_connections').doc(`${userId}_linkedin`).update({
        connection_status: 'error',
        error: `API error: ${response.status} - ${errorData.message || 'Unknown error'}`,
        access_token: null, // Invalidar el token
        expires_at: null,
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ status: "error", message: `Error al verificar LinkedIn: ${response.status} - ${errorData.message || 'Error desconocido'}. Por favor, intenta reconectar tu cuenta de LinkedIn.` }, { status: 200 });
    }

    const userData = await response.json();
    // Si la llamada es exitosa, la conexión es válida
    return NextResponse.json({ status: "success", message: `Conexión con LinkedIn activa para el usuario: ${userData.name || userData.sub}.` }, { status: 200 });

  } catch (e: any) {
    // Captura cualquier error inesperado (ej. problemas de red, errores de servidor)
    console.error(`Error checking LinkedIn connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_linkedin`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null,
      expires_at: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error inesperado al verificar LinkedIn: ${e.message}.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}