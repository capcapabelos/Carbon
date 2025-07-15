// app/api/integrations/gmail/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis'; // Importa googleapis
import { db, supabase } from '@/lib/token-db'; // Tu cliente de Supabase
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Tu función para refrescar tokens
import { getGmailOAuthClient } from '@/lib/google-auth'; // Tu función para obtener el cliente OAuth de Gmail

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener los tokens de Gmail del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at')
      .eq('user_id', userId)
      .eq('service_type', 'gmail')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Gmail connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Gmail connection found for this user." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at } = connectionData;

    if (!access_token || !refresh_token) {
      return NextResponse.json({ status: "error", message: "Gmail access or refresh token is missing." }, { status: 200 });
    }

    // 2. Comprobar si el token necesita ser refrescado
    const now = Date.now();
    const expiryTime = expires_at ? new Date(expires_at).getTime() : 0;
    const FIVE_MINUTES_IN_MS = 5 * 60 * 1000;
    const needsRefresh = !expires_at || (expiryTime - now < FIVE_MINUTES_IN_MS);

    if (needsRefresh) {
      console.log(`[Gmail Check] Token for user ${userId} needs refresh. Attempting...`);
      try {
        const refreshed = await refreshAccessToken('gmail', refresh_token);
        access_token = refreshed.accessToken;
        expires_at = refreshed.expiresAt.toISOString();

        // Actualizar Supabase con el nuevo access_token y expires_at
        await db.collection('api_connections').doc(`${userId}_gmail`).update({
          access_token: access_token,
          expires_at: expires_at,
          connection_status: 'connected',
          updated_at: new Date().toISOString(),
          error: null,
        });
        console.log(`[Gmail Check] Token for user ${userId} refreshed successfully.`);
      } catch (refreshError: any) {
        console.error(`[Gmail Check] Failed to refresh Gmail token for user ${userId}:`, refreshError.message);
        await db.collection('api_connections').doc(`${userId}_gmail`).update({
          access_token: null,
          expires_at: null,
          connection_status: 'error',
          error: `Refresh failed: ${refreshError.message}`,
          updated_at: new Date().toISOString(),
        });
        return NextResponse.json({ status: "error", message: `Error al refrescar token de Gmail: ${refreshError.message}. Por favor, intenta reconectar tu cuenta de Gmail.` }, { status: 200 });
      }
    }

    // 3. Inicializar el cliente de Gmail con el token válido
    const oauth2Client = getGmailOAuthClient();
    oauth2Client.setCredentials({ access_token: access_token });
    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    // 4. Realizar una llamada simple a la API de Gmail para verificar el token
    // Obtener el perfil del usuario es una buena forma de verificar.
    await gmail.users.getProfile({ userId: 'me' });

    // Si la llamada es exitosa, la conexión es válida
    return NextResponse.json({ status: "success", message: "Conexión con Gmail activa. ¡Listo para gestionar tu correo!" }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Gmail connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_gmail`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null,
      expires_at: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error al verificar Gmail: ${e.message}. Por favor, intenta reconectar tu cuenta de Gmail.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}