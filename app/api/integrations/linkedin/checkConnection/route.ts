// app/api/integrations/gmail/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis'; // Import googleapis
import { db, supabase } from '@/lib/token-db'; // Your Supabase client
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Your function to refresh tokens
import { getGmailOAuthClient } from '@/lib/google-auth'; // Your function to get the Gmail OAuth client

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Get the user's Gmail tokens from Supabase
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

    // 2. Check if the token needs to be refreshed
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

        // Update Supabase with the new access_token and expires_at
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

    // 3. Initialize the Gmail client with the valid token
    const oauth2Client = getGmailOAuthClient();
    oauth2Client.setCredentials({ access_token: access_token });
    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    // 4. Make a simple call to the Gmail API to verify the token
    // Getting the user's profile is a good way to verify.
    await gmail.users.getProfile({ userId: 'me' });

    // If the call is successful, the connection is valid
    return NextResponse.json({ status: "success", message: "Conexión con Gmail activa. ¡Listo para gestionar tu correo!" }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Gmail connection for user ${userId}:`, e.message);
    // If there is an error, the token is likely invalid or expired.
    await db.collection('api_connections').doc(`${userId}_gmail`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null, // Invalidate the token
      expires_at: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error al verificar Gmail: ${e.message}. Por favor, intenta reconectar tu cuenta de Gmail.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}