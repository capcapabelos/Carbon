// app/api/integrations/drive/listFiles/route.ts
import { NextRequest, NextResponse } from 'next/server'; // <--- ¡¡¡AÑADE ESTA IMPORTACIÓN!!!
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth';

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query') || undefined;
  
  let mimeTypeFilter = searchParams.get('mime_type');
  if (mimeTypeFilter === 'undefined' || mimeTypeFilter === 'null') {
      mimeTypeFilter = undefined;
  }

  let folderId = searchParams.get('folder_id');
  if (folderId === 'undefined' || folderId === 'null') {
      folderId = undefined;
  }

  // --- SOLUCIÓN A PRUEBA DE BALAS PARA maxResults ---
  const maxResultsParam = searchParams.get('max_results');
  let maxResults: number; // Declarar como 'let' para poder asignarle un valor
  
  console.log("DEBUG DRIVE LIST: Valor crudo de 'max_results' del searchParams:", maxResultsParam);

  // Intenta parsear solo si el valor no es null o 'undefined' como cadena
  if (maxResultsParam !== null && maxResultsParam !== 'undefined') {
      const parsed = parseInt(maxResultsParam, 10);
      if (!isNaN(parsed)) {
          maxResults = parsed;
          console.log("DEBUG DRIVE LIST: 'max_results' parseado con éxito:", maxResults);
      } else {
          maxResults = 10; // Si no es un número válido, usar el valor por defecto
          console.log("DEBUG DRIVE LIST: 'max_results' no es un número válido, usando por defecto:", maxResults);
      }
  } else {
      maxResults = 10; // Si es null o 'undefined', usar el valor por defecto
      console.log("DEBUG DRIVE LIST: 'max_results' es undefined/null, usando por defecto:", maxResults);
  }
  // --- FIN SOLUCIÓN A PRUEBA DE BALAS ---

  try {
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    const queryParts: string[] = [];

    if (query && query !== 'undefined' && query !== 'null') {
      queryParts.push(`fullText contains '${query}'`);
    }

    if (mimeTypeFilter) {
      queryParts.push(`mimeType = '${mimeTypeFilter}'`);
    }
    
    if (folderId) {
      queryParts.push(`'${folderId}' in parents`);
    } else {
      queryParts.push(`'root' in parents and trashed = false`);
    }

    const finalQ = queryParts.length > 0 ? queryParts.join(' and ') : undefined;

    console.log("DEBUG DRIVE LIST: Valor final de maxResults enviado a Google Drive:", maxResults); // Renombrado para claridad
    console.log("DEBUG DRIVE LIST: Cadena 'q' FINAL enviada a Google Drive:", finalQ || "Ninguna (undefined)");

    const res = await drive.files.list({
      q: finalQ,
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