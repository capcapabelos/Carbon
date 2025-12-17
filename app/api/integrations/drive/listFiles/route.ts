// app/api/integrations/drive/listFiles/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth';

// Función para verificar si la query ya parece ser una expresión de búsqueda de campo
const isFieldQuery = (q: string): boolean => {
    // Si contiene '=' o 'in parents' o 'contains', asumimos que es una expresión de campo.
    return q.includes('=') || q.includes('in parents') || q.includes('contains');
};

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  
  const query = searchParams.get('query') || undefined;

  let mimeTypeFilter: string | undefined;
  const rawMimeType = searchParams.get('mime_type');
  if (rawMimeType !== null && rawMimeType !== '' && rawMimeType !== 'undefined' && rawMimeType !== 'null') {
    mimeTypeFilter = rawMimeType;
  }

  let folderId: string | undefined;
  const rawFolderId = searchParams.get('folder_id');
  if (rawFolderId !== null && rawFolderId !== '' && rawFolderId !== 'undefined' && rawFolderId !== 'null') {
    folderId = rawFolderId;
  }

  // --- Lógica para maxResults (se mantiene igual) ---
  const maxResultsParam = searchParams.get('max_results');
  let maxResults: number;
  
  console.log("DEBUG DRIVE LIST: Raw value of 'max_results' from searchParams:", maxResultsParam);

  if (maxResultsParam !== null && maxResultsParam !== 'undefined') {
    const parsed = parseInt(maxResultsParam, 10);
    if (!isNaN(parsed)) {
      maxResults = parsed;
      console.log("DEBUG DRIVE LIST: 'max_results' successfully parsed:", maxResults);
    } else {
      maxResults = 10;
      console.log("DEBUG DRIVE LIST: 'max_results' is not a valid number, using default:", maxResults);
    }
  } else {
    maxResults = 10;
    console.log("DEBUG DRIVE LIST: 'max_results' is undefined/null, using default:", maxResults);
  }
  // --- FIN Lógica para maxResults ---

  try {
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    const queryParts: string[] = [];

    // ⭐ CORRECCIÓN CLAVE: Inyectar la query correctamente.
    if (query && query !== 'undefined' && query !== 'null') {
      // Si el query ya es una expresión de campo (ej: 'name = ...'), la usamos directamente.
      if (isFieldQuery(query)) {
        queryParts.push(query);
        console.log("DEBUG DRIVE LIST: Using query as field expression.");
      } else {
        // Si no, asumimos que es texto libre y lo envolvemos en fullText contains
        queryParts.push(`fullText contains '${query}'`);
        console.log("DEBUG DRIVE LIST: Using query wrapped in fullText contains.");
      }
    }
    // ---------------------------------------------

    if (mimeTypeFilter) {
      queryParts.push(`mimeType = '${mimeTypeFilter}'`);
    }
    
    // NOTA: Tu lógica actual fuerza 'root' si no hay folderId. Esto puede ser limitante.
    // Si quieres buscar en todo el Drive, NO deberías forzar 'root' in parents.
    // Mantendremos la lógica original para que siga funcionando en la carpeta raíz si no se especifica otra.
    if (folderId) {
      queryParts.push(`'${folderId}' in parents`);
    } else {
      // Si folderId es undefined, buscar en la raíz y no en la papelera
      queryParts.push(`'root' in parents`); // Quitamos `and trashed = false` de aquí
    }
    
    // **Importante:** Siempre excluimos los elementos en la papelera, a menos que se busque específicamente.
    // Esto asegura que el `name = '.env.local'` no falle si el archivo está en la papelera.
    queryParts.push(`trashed = false`);


    const finalQ = queryParts.length > 0 ? queryParts.join(' and ') : undefined;

    console.log("DEBUG DRIVE LIST: Final maxResults value sent to Google Drive:", maxResults);
    console.log("DEBUG DRIVE LIST: FINAL 'q' string sent to Google Drive:", finalQ || "None (undefined)");

    const res = await drive.files.list({
      q: finalQ,
      pageSize: maxResults,
      fields: 'files(id, name, mimeType, webViewLink, parents)',
    });

    const files = res.data.files;

    if (!files || files.length === 0) {
      return NextResponse.json({ files: [], message: 'No files or folders matching the search were found.' }, { status: 200 });
    }

    const formattedFiles = files.map(file => ({
      id: file.id,
      name: file.name,
      mime_type: file.mimeType,
      is_folder: file.mimeType === 'application/vnd.google-apps.folder',
      web_view_link: file.webViewLink,
      parent_folder_id: file.parents ? file.parents[0] : null,
    }));

    console.log(`✅ ${formattedFiles.length} Google Drive files/folders listed for user ${userId}`);
    return NextResponse.json({ status: "success", files: formattedFiles, message: 'Files and folders listed successfully.' }, { status: 200 });

  } catch (error: any) {
    console.error('Error listing Google Drive files:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive file listing.';
    return NextResponse.json({ status: "error", message: `Error listing Google Drive files/folders: ${errorMessage}` }, { status: 200 });
  }
}