// app/api/integrations/drive/createFolder/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Importa la función de validación de tokens

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { folder_name, parent_folder_id } = await req.json();

  if (!folder_name) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: folder_name.' }, { status: 400 });
  }

  try {
    // ⭐ CAMBIO CLAVE: Obtener el cliente OAuth2 validado y tokens desde la función centralizada
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    const fileMetadata: any = {
      name: folder_name,
      mimeType: 'application/vnd.google-apps.folder', // MIME type para carpetas
    };

    if (parent_folder_id) {
      fileMetadata.parents = [parent_folder_id];
    }

    const res = await drive.files.create({
      requestBody: fileMetadata,
      fields: 'id, name, webViewLink, parents', // Solicitar campos específicos
    });

    console.log(`✅ Carpeta creada en Google Drive con éxito para el usuario ${userId}:`, res.data.id);
    return NextResponse.json({
      status: "success",
      message: `Carpeta "${res.data.name}" creada con éxito en Google Drive.`,
      action_details: {
        folder_id: res.data.id,
        folder_name: res.data.name,
        web_view_link: res.data.webViewLink,
        parent_folder_id: res.data.parents ? res.data.parents[0] : null,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error creating Google Drive folder:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive folder creation.';
    return NextResponse.json({ status: "error", message: `Error al crear carpeta en Google Drive: ${errorMessage}` }, { status: 200 });
  }
}