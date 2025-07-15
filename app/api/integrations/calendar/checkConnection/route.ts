// app/api/integrations/google-calendar/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis'; // Importa googleapis
import { db, supabase } from '@/lib/token-db'; // Tu cliente de Supabase
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Tu función para refrescar tokens
import { getCalendarOAuthClient } from '@/lib/google-auth'; // Tu función para obtener el cliente OAuth de Calendar

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener los tokens de Google Calendar del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at')
      .eq('user_id', userId)
      .eq('service_type', 'calendar')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Google Calendar connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Google Calendar connection found for this user." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at } = connectionData;

    if (!access_token || !refresh_token) {
      return NextResponse.json({ status: "error", message: "Google Calendar access or refresh token is missing." }, { status: 200 });
    }

    // 2. Comprobar si el token necesita ser refrescado
    const now = Date.now();
    const expiryTime = expires_at ? new Date(expires_at).getTime() : 0;
    const FIVE_MINUTES_IN_MS = 5 * 60 * 1000;
    const needsRefresh = !expires_at || (expiryTime - now < FIVE_MINUTES_IN_MS);

    if (needsRefresh) {
      console.log(`[Calendar Check] Token for user ${userId} needs refresh. Attempting...`);
      try {
        const refreshed = await refreshAccessToken('calendar', refresh_token);
        access_token = refreshed.accessToken;
        expires_at = refreshed.expiresAt.toISOString();

        // Actualizar Supabase con el nuevo access_token y expires_at
        await db.collection('api_connections').doc(`${userId}_calendar`).update({
          access_token: access_token,
          expires_at: expires_at,
          connection_status: 'connected',
          updated_at: new Date().toISOString(),
          error: null,
        });
        console.log(`[Calendar Check] Token for user ${userId} refreshed successfully.`);
      } catch (refreshError: any) {
        console.error(`[Calendar Check] Failed to refresh Calendar token for user ${userId}:`, refreshError.message);
        await db.collection('api_connections').doc(`${userId}_calendar`).update({
          access_token: null,
          expires_at: null,
          connection_status: 'error',
          error: `Refresh failed: ${refreshError.message}`,
          updated_at: new Date().toISOString(),
        });
        return NextResponse.json({ status: "error", message: `Error al refrescar token de Google Calendar: ${refreshError.message}. Por favor, intenta reconectar tu cuenta de Google Calendar.` }, { status: 200 });
      }
    }

    // 3. Inicializar el cliente de Google Calendar con el token válido
    const oauth2Client = getCalendarOAuthClient();
    oauth2Client.setCredentials({ access_token: access_token });
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    // 4. Realizar una llamada simple a la API de Calendar para verificar el token
    // Listar calendarios es una buena forma de verificar.
    await calendar.calendarList.list({ minAccessRole: 'owner' });

    // Si la llamada es exitosa, la conexión es válida
    return NextResponse.json({ status: "success", message: "Conexión con Google Calendar activa. ¡Listo para planificar tus eventos!" }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Google Calendar connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_calendar`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null,
      expires_at: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error al verificar Google Calendar: ${e.message}. Por favor, intenta reconectar tu cuenta de Google Calendar.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}