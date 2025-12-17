import { NextRequest, NextResponse } from 'next/server';
import { google, drive_v3 } from 'googleapis'; // Importamos drive_v3 para los tipos
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; 

// ----------------------------------------------------------------------------------
// ⭐ FUNCIÓN CLAVE: Búsqueda flexible por ID o Nombre
// ----------------------------------------------------------------------------------
async function findFileByIdOrName(driveClient: drive_v3.Drive, identifier: string) {
    let fileDetails: drive_v3.Schema$File | null = null;

    // 1. INTENTO 1: Buscar directamente por ID (Fastest/Most Reliable)
    try {
        console.log(`[Drive] Intentando buscar por ID/identificador: ${identifier}`);
        const res = await driveClient.files.get({
            fileId: identifier,
            fields: 'id, name, mimeType, webViewLink, webContentLink, size, createdTime, modifiedTime, parents, owners, permissions',
        });
        fileDetails = res.data;
        if (fileDetails.id) {
             console.log(`[Drive] ✅ Éxito en la búsqueda directa por ID.`);
             return fileDetails; 
        }
    } catch (e: any) {
        // Manejamos específicamente los errores 404 (Not Found) para caer al fallback de nombre.
        if (!e.message.includes('notFound') && !e.message.includes('File not found')) {
            throw e; 
        }
    }

    // 2. INTENTO 2: Buscar por NOMBRE (Fallback más flexible)
    console.log(`[Drive] Falló la búsqueda por ID. Intentando buscar por nombre: ${identifier}`);
    try {
        const searchRes = await driveClient.files.list({
            q: `name contains '${identifier}' and trashed=false`,
            fields: 'files(id, name, mimeType, webViewLink, webContentLink, size, createdTime, modifiedTime, parents, owners, permissions)',
            spaces: 'drive', 
            pageSize: 1, 
        });

        if (searchRes.data.files && searchRes.data.files.length > 0) {
            console.log(`[Drive] ✅ Éxito en la búsqueda por nombre.`);
            return searchRes.data.files[0]; 
        }
    } catch (e) {
        console.error(`Error durante la búsqueda por nombre para ${identifier}:`, e);
        throw new Error("Error en la búsqueda por nombre de Google Drive.");
    }

    return null; 
}


// ----------------------------------------------------------------------------------
// ⭐ FUNCIÓN PRINCIPAL GET (Ruta de API)
// ----------------------------------------------------------------------------------
export async function GET(req: NextRequest) {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
        return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const identifier = searchParams.get('file_id'); 

    if (!identifier) {
        return NextResponse.json({ status: "error", message: 'Missing required parameter: file_id (or name) to get details.' }, { status: 400 });
    }

    try {
        // Obtener el cliente OAuth2 validado
        const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
        const drive = google.drive({ version: 'v3', auth: oauth2Client });

        // Llamar a la función de búsqueda flexible
        const fileDetails = await findFileByIdOrName(drive, identifier);

        if (!fileDetails || !fileDetails.id) {
            return NextResponse.json({ status: "error", message: `File or folder named/ID '${identifier}' not found in Google Drive.` }, { status: 404 });
        }

        // Si la búsqueda fue exitosa
        console.log(`✅ Drive file details for ID ${fileDetails.id} successfully retrieved for user ${userId}`);
        
        return NextResponse.json({
            status: "success",
            message: `Details for "${fileDetails.name}" successfully retrieved.`,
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
                // SOLUCIÓN AL ERROR DE TIPADO:
                // Se define explícitamente el tipo del iterador 'o' como drive_v3.Schema$User
                owners: fileDetails.owners?.map((o: drive_v3.Schema$User) => o.emailAddress),
            }
        }, { status: 200 });

    } catch (error: any) {
        console.error(`Error crítico en la obtención de detalles del archivo para ${identifier}:`, error.message || error);
        const errorMessage = error.message || 'Unknown error during Google Drive file details retrieval.';
        
        return NextResponse.json({ status: "error", message: `Error retrieving Google Drive file/folder details: ${errorMessage}` }, { status: 200 });
    }
}