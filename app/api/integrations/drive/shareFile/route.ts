// app/api/integrations/drive/shareFile/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { google } from 'googleapis';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Necessary for refreshing Google tokens

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { file_id, recipient_email, role } = await req.json();

  if (!file_id || typeof file_id !== 'string' || file_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "The file ID is required for sharing." }, { status: 400 });
  }
  if (!recipient_email || typeof recipient_email !== 'string' || recipient_email.trim() === '') {
    return NextResponse.json({ status: "error", message: "The recipient email is required." }, { status: 400 });
  }
  if (!role || !['reader', 'writer', 'commenter'].includes(role)) {
    return NextResponse.json({ status: "error", message: "The role ('reader', 'writer', 'commenter') is required and valid." }, { status: 400 });
  }

  try {
    let { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at')
      .eq('user_id', userId)
      .eq('service_type', 'drive')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Google Drive connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Google Drive connection found for this user. Please connect Google Drive." }, { status: 200 });
    }

    let accessToken = connectionData.access_token;
    let expiresAt = connectionData.expires_at ? new Date(connectionData.expires_at) : null;
    const refreshToken = connectionData.refresh_token;

    // Refrescar el token si está expirado o a punto de expirar (JIT Refresh)
    const FIVE_MINUTES = 5 * 60 * 1000;
    if (refreshToken && (!expiresAt || (expiresAt.getTime() - Date.now() < FIVE_MINUTES))) {
      try {
        console.log(`[Google Drive] Token about to expire or expired. Refreshing for user ${userId}.`);
        const refreshed = await refreshAccessToken('drive', refreshToken);
        accessToken = refreshed.accessToken;
        expiresAt = refreshed.expiresAt;

        // Actualizar el nuevo token y expiración en Supabase
        await db.collection('api_connections')
          .doc(`${userId}_drive`)
          .update({
            access_token: accessToken,
            expires_at: expiresAt.toISOString(),
            updated_at: new Date().toISOString(),
          });
        console.log(`[Google Drive] Token refreshed successfully for user ${userId}.`);
      } catch (refreshError: any) {
        console.error(`Error refreshing Google Drive token for user ${userId}:`, refreshError.message);
        // Desconectar si el refresco falla
        await db.collection('api_connections')
          .doc(`${userId}_drive`)
          .update({
            connection_status: 'disconnected',
            access_token: null,
            expires_at: null,
            refresh_token: null,
            error: `Failed to refresh token: ${refreshError.message}`,
            updated_at: new Date().toISOString(),
          });
        return NextResponse.json({ status: "error", message: "Could not refresh Google Drive token. Please reconnect your account." }, { status: 200 });
      }
    }

    const auth = new google.auth.OAuth2();
    auth.setCredentials({ access_token: accessToken });

    const drive = google.drive({ version: 'v3', auth });

    const permission = {
      type: 'user',
      role: role,
      emailAddress: recipient_email,
    };

    // ⭐ SURGICAL CORRECTION: Change drive.files.createPermission to drive.permissions.create
    const res = await drive.permissions.create({
      fileId: file_id,
      requestBody: permission,
      sendNotificationEmail: true, // Sends a notification email to the recipient
      // You can add transferOwnership: true if the role is 'owner'
    });

    console.log(`Google Drive File/Folder ${file_id} shared successfully with ${recipient_email} (${role}) for user ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `File/Folder shared successfully with ${recipient_email} with role '${role}'!`,
      file_id: file_id,
      permission_id: res.data.id,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error sharing file in Google Drive for user ${userId}:`, e.message);
    let errorMessage = `Unexpected error: ${e.message}. Could not share the file in Google Drive.`;
    if (e.code === 404) {
        errorMessage = `Error: File or folder not found with ID ${file_id}. Ensure it exists and you have permissions.`;
    } else if (e.code === 403) {
        errorMessage = `Permission error: You do not have the necessary permissions to share this file, or the recipient already has access.`;
    } else if (e.errors && e.errors[0]?.reason === 'rateLimitExceeded') {
        errorMessage = `Error: Google Drive API quota exceeded. Please try again later.`;
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}