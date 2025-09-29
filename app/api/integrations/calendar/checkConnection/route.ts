// app/api/integrations/calendar/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis'; // Import googleapis
import { db, supabase } from '@/lib/token-db'; // Your Supabase client
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Your function to refresh tokens
import { getCalendarOAuthClient } from '@/lib/google-auth'; // Your function to get the Calendar OAuth client

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Get the user's Google Calendar tokens from Supabase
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

    // 2. Check if the token needs to be refreshed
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

        // Update Supabase with the new access_token and expires_at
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

    // 3. Initialize the Google Calendar client with the valid token
    const oauth2Client = getCalendarOAuthClient();
    oauth2Client.setCredentials({ access_token: access_token });
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    // 4. Make a simple call to the Calendar API to verify the token
    // Listing calendars is a good way to verify.
    await calendar.calendarList.list({ minAccessRole: 'owner' });

    // If the call is successful, the connection is valid
    return NextResponse.json({ status: "success", message: "Conexión con Google Calendar activa. ¡Listo para planificar tus eventos!" }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Google Calendar connection for user ${userId}:`, e.message);
    // If there is an error, the token is likely invalid or expired.
    await db.collection('api_connections').doc(`${userId}_calendar`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null, // Invalidate the token
      expires_at: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error al verificar Google Calendar: ${e.message}. Por favor, intenta reconectar tu cuenta de Google Calendar.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}