// app/api/integrations/drive/listFiles/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Importa la función de validación de tokens

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query') || undefined;
  const mimeType = searchParams.get('mime_type') || undefined;
  const folderId = searchParams.get('folder_id') || undefined;
  const maxResults = parseInt(searchParams.get('max_results') || '10', 10);

  try {
    // ⭐ CAMBIO CLAVE: Obtener el cliente OAuth2 validado y tokens desde la función centralizada
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    let q = '';
    const queryParts: string[] = [];

    if (query) {
      queryParts.push(`fullText contains '${query}'`);
    }
    if (mimeType) {
      queryParts.push(`mimeType = '${mimeType}'`);
    }
    if (folderId) {
      queryParts.push(`'${folderId}' in parents`);
    } else {
      queryParts.push(`'root' in parents and trashed = false`);
    }

    if (queryParts.length > 0) {
      q = queryParts.join(' and ');
    }

    const res = await drive.files.list({
      q: q || undefined,
      pageSize: maxResults,
      fields: 'files(id, name, mimeType, webViewLink, parents)',
    });

    const files = res.data.files;

    if (!files || files.length === 0) {
      return NextResponse.json({ files: [], message: 'No se encontraron archivos o carpetas que coincidan con la búsqueda.' }, { status: 200 });
    }

    const formattedFiles = files.map(file => ({
      id: file.id,
      name: file.name,
      mime_type: file.mimeType,
      is_folder: file.mimeType === 'application/vnd.google-apps.folder',
      web_view_link: file.webViewLink,
      parent_folder_id: file.parents ? file.parents[0] : null,
    }));

    console.log(`✅ Se listaron ${formattedFiles.length} archivos/carpetas de Google Drive para el usuario ${userId}`);
    return NextResponse.json({ status: "success", files: formattedFiles, message: 'Archivos y carpetas listados con éxito.' }, { status: 200 });

  } catch (error: any) {
    console.error('Error listing Google Drive files:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive file listing.';
    return NextResponse.json({ status: "error", message: `Error al listar archivos/carpetas de Google Drive: ${errorMessage}` }, { status: 200 });
  }
}