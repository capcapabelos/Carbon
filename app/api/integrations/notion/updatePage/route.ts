import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';
import { BlockObjectRequest, UpdatePageParameters } from '@notionhq/client/build/src/api-endpoints';

// Función para verificar si una cadena parece un UUID de Notion (copia de la anterior)
const isNotionUuid = (str: string): boolean => {
    // Un UUID de Notion puede tener guiones o estar en formato sin guiones (32 caracteres)
    const cleaned = str.replace(/-/g, '');
    return /^[0-9a-f]{32}$/i.test(cleaned);
};

export async function POST(req: Request) {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
        return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
    }

    const { page_id, new_content, properties_to_update } = await req.json();

    if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
        return NextResponse.json({ status: "error", message: "The page ID/Title is required for updating." }, { status: 400 });
    }
    if (!new_content && !properties_to_update) {
        return NextResponse.json({ status: "error", message: "Either 'new_content' or 'properties_to_update' is required to update the page." }, { status: 400 });
    }

    try {
        // 1. Obtener Token de Acceso de Notion
        const { data: connectionData, error: fetchError } = await supabase
            .from('api_connections')
            .select('access_token')
            .eq('user_id', userId)
            .eq('service_type', 'notion')
            .single();

        if (fetchError || !connectionData || !connectionData.access_token) {
            console.error(`Notion connection not found for user ${userId}:`, fetchError?.message);
            return NextResponse.json({ status: "error", message: "No Notion connection found for this user. Please connect Notion." }, { status: 200 });
        }

        const notion = new NotionClient({
            auth: connectionData.access_token,
        });

        // --- INICIO DE LA MEJORA CLAVE: Búsqueda por Título ---
        let targetPageId = page_id;

        if (!isNotionUuid(page_id)) {
            console.log(`Input "${page_id}" is not a UUID. Searching Notion for a page with this title to update...`);

            const searchResponse = await notion.search({
                query: page_id,
                filter: {
                    property: 'object',
                    value: 'page', // Solo buscamos páginas
                },
                page_size: 1, // Queremos el resultado más relevante
            });

            if (searchResponse.results.length === 0) {
                return NextResponse.json({
                    status: "error",
                    message: `Error: No se encontró ninguna página de Notion con el título "${page_id}" a la que la integración tenga acceso para actualizar.`,
                }, { status: 200 });
            }

            // El ID de la página encontrada es nuestro objetivo
            targetPageId = searchResponse.results[0].id;
            console.log(`Found page ID: ${targetPageId}`);
        } else {
            console.log(`Input "${page_id}" is a valid UUID. Using it directly.`);
        }
        // --- FIN DE LA MEJORA CLAVE ---

        // 2. Preparar el Payload de Actualización de Propiedades (si aplica)
        const updatePayload: UpdatePageParameters = {
            page_id: targetPageId, // Usamos el ID encontrado/validado
        };

        if (properties_to_update) {
            updatePayload.properties = properties_to_update;
            // Realizar la actualización de propiedades antes de añadir contenido
            await notion.pages.update(updatePayload);
            console.log(`Page properties for ${targetPageId} updated successfully.`);
        }
        
        // 3. Añadir Nuevo Contenido (si aplica)
        if (new_content) {
            // Creamos un nuevo bloque de párrafo para el contenido. 
            // Esto es una simplificación; para soportar Markdown complejo,
            // necesitarías una función que convierta Markdown a un array de BlockObjectRequest.
            const appendBlock: BlockObjectRequest = {
                object: 'block',
                type: 'paragraph',
                paragraph: {
                    rich_text: [{
                        type: 'text',
                        text: { content: new_content },
                    }],
                },
            };

            try {
                // block_id para `blocks.children.append` DEBE ser el ID de la página 
                // para añadir contenido al cuerpo principal de la página.
                await notion.blocks.children.append({
                    block_id: targetPageId, 
                    children: [appendBlock],
                });
                console.log(`Content appended to page ${targetPageId}.`);
            } catch (appendError: any) {
                console.warn(`Warning: Could not append content to the end of page ${targetPageId}. Reason: ${appendError.message}.`);
                // Si falla el append, aún podemos reportar éxito si se actualizaron las propiedades.
            }
        }

        // 4. Respuesta Final
        return NextResponse.json({
            status: "success",
            message: `Notion page (ID: ${targetPageId}) updated successfully.`,
            page_id: targetPageId,
        }, { status: 200 });

    } catch (e: any) {
        console.error(`Unexpected error updating page in Notion (ID: ${page_id}) for user ${userId}:`, e.message);
        let errorMessage = `Unexpected error: ${e.message}. Could not update the page in Notion.`;
        if (e.code === 'object_not_found') {
            errorMessage = `Error updating page in Notion: Page with ID "${page_id}" was not found or you do not have access.`
        } else if (e.code === 'validation_error') {
            errorMessage = `Validation error updating page in Notion: ${e.message}. Check property IDs or value formatting.`
        }
        return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
    }
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}