// app/api/integrations/drive/getFileDetails/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Importa la función de validación de tokens

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const fileId = searchParams.get('file_id');

  if (!fileId) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: file_id to get details.' }, { status: 400 });
  }

  try {
    // ⭐ CAMBIO CLAVE: Obtener el cliente OAuth2 validado y tokens desde la función centralizada
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    const res = await drive.files.get({
      fileId: fileId,
      fields: 'id, name, mimeType, webViewLink, webContentLink, size, createdTime, modifiedTime, parents, owners, permissions',
    });

    const fileDetails = res.data;

    if (!fileDetails.id) {
        return NextResponse.json({ status: "error", message: `Archivo o carpeta con ID ${fileId} no encontrado.` }, { status: 404 });
    }

    console.log(`✅ Detalles del archivo Drive ID ${fileId} obtenidos con éxito para el usuario ${userId}`);
    return NextResponse.json({
      status: "success",
      message: `Detalles para "${fileDetails.name}" obtenidos con éxito.`,
      file_details: {
        id: fileDetails.id,
        name: fileDetails.name,
        mime_type: fileDetails.mimeType,
        is_folder: fileDetails.mimeType === 'application/vnd.google-apps.folder',
        web_view_link: fileDetails.webViewLink,
        web_content_link: fileDetails.webContentLink,
        size: fileDetails.size,
        created_time: fileDetails.createdTime,
        modified_time: fileDetails.modifiedTime,
        parent_folder_ids: fileDetails.parents,
        owners: fileDetails.owners?.map(o => o.emailAddress),
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error(`Error getting Google Drive file details for ID ${fileId}:`, error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive file details retrieval.';
    return NextResponse.json({ status: "error", message: `Error al obtener detalles de archivo/carpeta de Google Drive: ${errorMessage}` }, { status: 200 });
  }
}