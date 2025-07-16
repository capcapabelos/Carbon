// app/api/integrations/drive/uploadFile/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Importa la función de validación de tokens

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { filename, mime_type, content_base64, parent_folder_id } = await req.json();

  if (!filename || !mime_type || !content_base64) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: filename, mime_type, and content_base64.' }, { status: 400 });
  }

  try {
    // ⭐ CAMBIO CLAVE: Obtener el cliente OAuth2 validado y tokens desde la función centralizada
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    // Extraer el contenido Base64 sin el prefijo "data:mime_type;base64,"
    const base64Data = content_base64.split(',')[1] || content_base64;
    const decodedContent = Buffer.from(base64Data, 'base64');

    const fileMetadata: any = {
      name: filename,
      mimeType: mime_type,
    };

    if (parent_folder_id) {
      fileMetadata.parents = [parent_folder_id];
    }

    const res = await drive.files.create({
      requestBody: fileMetadata,
      media: {
        mimeType: mime_type,
        body: decodedContent,
      },
      fields: 'id, name, mimeType, webViewLink, parents', // Solicitar campos específicos
    });

    console.log(`✅ Archivo subido a Google Drive con éxito para el usuario ${userId}:`, res.data.id);
    return NextResponse.json({
      status: "success",
      message: `Archivo "${res.data.name}" subido con éxito a Google Drive.`,
      action_details: {
        file_id: res.data.id,
        file_name: res.data.name,
        mime_type: res.data.mimeType,
        web_view_link: res.data.webViewLink,
        parent_folder_id: res.data.parents ? res.data.parents[0] : null,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error uploading Google Drive file:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive file upload.';
    return NextResponse.json({ status: "error", message: `Error al subir archivo a Google Drive: ${errorMessage}` }, { status: 200 });
  }
}