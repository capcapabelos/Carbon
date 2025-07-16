// app/api/integrations/drive/shareFile/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { google } from 'googleapis';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken'; // Necesario para refrescar tokens de Google

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { file_id, recipient_email, role } = await req.json();

  if (!file_id || typeof file_id !== 'string' || file_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "El ID del archivo es obligatorio para compartir." }, { status: 400 });
  }
  if (!recipient_email || typeof recipient_email !== 'string' || recipient_email.trim() === '') {
    return NextResponse.json({ status: "error", message: "El email del destinatario es obligatorio." }, { status: 400 });
  }
  if (!role || !['reader', 'writer', 'commenter'].includes(role)) {
    return NextResponse.json({ status: "error", message: "El rol ('reader', 'writer', 'commenter') es obligatorio y válido." }, { status: 400 });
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
      return NextResponse.json({ status: "error", message: "No Google Drive connection found for this user. Por favor, conecta Google Drive." }, { status: 200 });
    }

    let accessToken = connectionData.access_token;
    let expiresAt = connectionData.expires_at ? new Date(connectionData.expires_at) : null;
    const refreshToken = connectionData.refresh_token;

    // Refrescar el token si está expirado o a punto de expirar (JIT Refresh)
    const FIVE_MINUTES = 5 * 60 * 1000;
    if (refreshToken && (!expiresAt || (expiresAt.getTime() - Date.now() < FIVE_MINUTES))) {
      try {
        console.log(`[Google Drive] Token a punto de expirar o expirado. Refrescando para usuario ${userId}.`);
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
        console.log(`[Google Drive] Token refrescado exitosamente para usuario ${userId}.`);
      } catch (refreshError: any) {
        console.error(`Error al refrescar el token de Google Drive para usuario ${userId}:`, refreshError.message);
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
        return NextResponse.json({ status: "error", message: "No se pudo refrescar el token de Google Drive. Por favor, reconecta tu cuenta." }, { status: 200 });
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

    // ⭐ CORRECCIÓN QUIRÚRGICA: Cambiar drive.files.createPermission a drive.permissions.create
    const res = await drive.permissions.create({
      fileId: file_id,
      requestBody: permission,
      sendNotificationEmail: true, // Envía un email de notificación al destinatario
      // Puedes añadir transferOwnership: true si el rol es 'owner'
    });

    console.log(`Archivo/Carpeta de Google Drive ${file_id} compartido exitosamente con ${recipient_email} (${role}) para usuario ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `¡Archivo/Carpeta compartido exitosamente con ${recipient_email} con rol '${role}'!`,
      file_id: file_id,
      permission_id: res.data.id,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al compartir archivo en Google Drive para user ${userId}:`, e.message);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo compartir el archivo en Google Drive.`;
    if (e.code === 404) {
        errorMessage = `Error: Archivo o carpeta no encontrada con el ID ${file_id}. Asegúrate de que existe y tienes permisos.`;
    } else if (e.code === 403) {
        errorMessage = `Error de permisos: No tienes los permisos necesarios para compartir este archivo o el destinatario ya tiene acceso.`;
    } else if (e.errors && e.errors[0]?.reason === 'rateLimitExceeded') {
        errorMessage = `Error: Se excedió la cuota de la API de Google Drive. Inténtalo de nuevo más tarde.`;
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