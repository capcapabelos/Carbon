// app/api/integrations/drive/shareFile/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Importa la función de validación de tokens

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { file_id, recipient_email, role } = await req.json();

  if (!file_id || !recipient_email || !role) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: file_id, recipient_email, and role.' }, { status: 400 });
  }

  const allowedRoles = ['reader', 'writer', 'commenter'];
  if (!allowedRoles.includes(role)) {
    return NextResponse.json({ status: "error", message: `Invalid role specified. Allowed roles are: ${allowedRoles.join(', ')}.` }, { status: 400 });
  }

  try {
    // ⭐ CAMBIO CLAVE: Obtener el cliente OAuth2 validado y tokens desde la función centralizada
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    const permission: any = {
      type: 'user',
      role: role,
      emailAddress: recipient_email,
    };

    const res = await drive.files.createPermission({
      fileId: file_id,
      requestBody: permission,
      sendNotificationEmail: true,
      fields: 'id, role, type',
    });

    console.log(`✅ Archivo Drive ID ${file_id} compartido con éxito para el usuario ${userId}`);
    return NextResponse.json({
      status: "success",
      message: `Archivo compartido con "${recipient_email}" como "${role}" con éxito.`,
      action_details: {
        file_id: file_id,
        recipient_email: recipient_email,
        role: role,
        permission_id: res.data.id,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error sharing Google Drive file:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive file sharing.';
    return NextResponse.json({ status: "error", message: `Error al compartir archivo de Google Drive: ${errorMessage}` }, { status: 200 });
  }
}