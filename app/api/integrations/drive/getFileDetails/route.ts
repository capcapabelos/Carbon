import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; 

// ----------------------------------------------------------------------------------
// ⭐ FUNCIÓN CLAVE: Búsqueda flexible por ID o Nombre
// ----------------------------------------------------------------------------------
async function findFileByIdOrName(driveClient: any, identifier: string) {
    let fileDetails = null;

    // 1. INTENTO 1: Buscar directamente por ID (Fastest/Most Reliable)
    // Intentamos obtener los detalles del archivo directamente con el identificador.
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
        // Si el error NO es un 404 (e.g., permisos o conexión), lo relanzamos.
        if (!e.message.includes('notFound') && !e.message.includes('File not found')) {
            throw e; 
        }
    }

    // 2. INTENTO 2: Buscar por NOMBRE (Fallback más flexible)
    // Esto se ejecuta si la búsqueda por ID falló con un 404 o no devolvió un ID.
    console.log(`[Drive] Falló la búsqueda por ID. Intentando buscar por nombre: ${identifier}`);
    try {
        // ⭐ CAMBIO CLAVE: Utilizamos 'name contains' para búsquedas más flexibles 
        // y menos propensas a errores por mayúsculas/minúsculas o espacios.
        const searchRes = await driveClient.files.list({
            q: `name contains '${identifier}' and trashed=false`, // ⚠️ MODIFICADO
            fields: 'files(id, name, mimeType, webViewLink, webContentLink, size, createdTime, modifiedTime, parents, owners, permissions)',
            spaces: 'drive', 
            pageSize: 1, // Obtenemos solo el primer resultado coincidente
        });

        if (searchRes.data.files && searchRes.data.files.length > 0) {
            console.log(`[Drive] ✅ Éxito en la búsqueda por nombre.`);
            return searchRes.data.files[0]; // Devolvemos el primer resultado encontrado
        }
    } catch (e) {
        // En caso de error durante la búsqueda por lista (e.g., permisos), lo registramos.
        console.error(`Error durante la búsqueda por nombre para ${identifier}:`, e);
        // Lanzamos un error genérico para que el bloque try/catch principal lo maneje.
        throw new Error("Error en la búsqueda por nombre de Google Drive.");
    }


    // 3. Fallo total
    return null; // Si no se encontró ni por ID ni por nombre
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
    const identifier = searchParams.get('file_id'); // Recibe el ID o el nombre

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
            // Este es el error que viste en el log, ahora devuelto si AMBAS búsquedas fallan.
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
                owners: fileDetails.owners?.map(o => o.emailAddress),
            }
        }, { status: 200 });

    } catch (error: any) {
        // Manejo de errores críticos (permisos, tokens, conexión, etc.)
        console.error(`Error crítico en la obtención de detalles del archivo para ${identifier}:`, error.message || error);
        const errorMessage = error.message || 'Unknown error during Google Drive file details retrieval.';
        
        // Devolvemos el error en formato JSON para que sea manejado por el LLM o el frontend.
        return NextResponse.json({ status: "error", message: `Error retrieving Google Drive file/folder details: ${errorMessage}` }, { status: 200 });
    }
}