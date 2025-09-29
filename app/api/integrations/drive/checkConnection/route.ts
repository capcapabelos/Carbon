// app/api/integrations/google-drive/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { google } from 'googleapis'; // Import googleapis
import { db, supabase } from '@/lib/token-db'; // Your Supabase client
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Your function to refresh tokens
import { getDriveOAuthClient } from '@/lib/google-auth'; // Ensure you have a function to get the Drive OAuth client

// Add this function to lib/google-auth.ts if you don't have it:
/*
export const getDriveOAuthClient = () => {
    if (!process.env.GOOGLE_DRIVE_CLIENT_ID || !process.env.GOOGLE_DRIVE_CLIENT_SECRET || !process.env.GOOGLE_DRIVE_REDIRECT_URI) {
        throw new Error('Missing Google Drive OAuth environment variables. Please check GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, and GOOGLE_DRIVE_REDIRECT_URI.');
    }
    return new google.auth.OAuth2(
        process.env.GOOGLE_DRIVE_CLIENT_ID,
        process.env.GOOGLE_DRIVE_CLIENT_SECRET,
        process.env.GOOGLE_DRIVE_REDIRECT_URI
    );
};
*/

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Get the user's Google Drive tokens from Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at')
      .eq('user_id', userId)
      .eq('service_type', 'drive')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Google Drive connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Google Drive connection found for this user." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at } = connectionData;

    if (!access_token || !refresh_token) {
      return NextResponse.json({ status: "error", message: "Google Drive access or refresh token is missing." }, { status: 200 });
    }

    // 2. Check if the token needs to be refreshed
    const now = Date.now();
    const expiryTime = expires_at ? new Date(expires_at).getTime() : 0;
    const FIVE_MINUTES_IN_MS = 5 * 60 * 1000;
    const needsRefresh = !expires_at || (expiryTime - now < FIVE_MINUTES_IN_MS);

    if (needsRefresh) {
      console.log(`[Drive Check] Token for user ${userId} needs refresh. Attempting...`);
      try {
        const refreshed = await refreshAccessToken('drive', refresh_token);
        access_token = refreshed.accessToken;
        expires_at = refreshed.expiresAt.toISOString(); // Update expires_at with the new value

        // Update Supabase with the new access_token and expires_at
        await db.collection('api_connections').doc(`${userId}_drive`).update({
          access_token: access_token,
          expires_at: expires_at,
          connection_status: 'connected',
          updated_at: new Date().toISOString(),
          error: null, // Clear previous errors
        });
        console.log(`[Drive Check] Token for user ${userId} refreshed successfully.`);
      } catch (refreshError: any) {
        console.error(`[Drive Check] Failed to refresh Drive token for user ${userId}:`, refreshError.message);
        await db.collection('api_connections').doc(`${userId}_drive`).update({
          access_token: null,
          expires_at: null,
          connection_status: 'error',
          error: `Refresh failed: ${refreshError.message}`,
          updated_at: new Date().toISOString(),
        });
        return NextResponse.json({ status: "error", message: `Error al refrescar token de Google Drive: ${refreshError.message}. Por favor, intenta reconectar tu cuenta de Google Drive.` }, { status: 200 });
      }
    }

    // 3. Initialize the Google Drive client with the valid token
    const oauth2Client = getDriveOAuthClient();
    oauth2Client.setCredentials({ access_token: access_token });
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    // 4. Make a simple call to the Drive API to verify the token
    // Listing files with a limit (pageSize: 1) is a good way to verify.
    await drive.files.list({ pageSize: 1, fields: 'nextPageToken, files(id, name)' });

    // If the call is successful, the connection is valid
    return NextResponse.json({ status: "success", message: "Conexión con Google Drive activa. ¡Listo para gestionar tus archivos!" }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Google Drive connection for user ${userId}:`, e.message);
    // If there is an error, the token is likely invalid or expired.
    await db.collection('api_connections').doc(`${userId}_drive`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null, // Invalidate the token
      expires_at: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error al verificar Google Drive: ${e.message}. Por favor, intenta reconectar tu cuenta de Google Drive.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}