// app/api/integrations/notion/updatePage/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';
import { BlockObjectRequest, UpdatePageParameters } from '@notionhq/client/build/src/api-endpoints'; // Importar tipos para mayor precisión

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { page_id, new_content, properties_to_update } = await req.json();

  if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "El ID de la página es obligatorio para actualizar." }, { status: 400 });
  }
  if (!new_content && !properties_to_update) {
    return NextResponse.json({ status: "error", message: "Se requiere 'new_content' o 'properties_to_update' para actualizar la página." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'notion')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Notion connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Notion connection found for this user. Por favor, conecta Notion." }, { status: 200 });
    }

    const notion = new NotionClient({
      auth: connectionData.access_token,
    });

    const updatePayload: UpdatePageParameters = {
      page_id: page_id,
    };

    if (properties_to_update) {
      updatePayload.properties = properties_to_update;
    }

    if (new_content) {
      // Para añadir contenido a una página existente, necesitamos saber su bloque padre (la página misma)
      // y añadir un nuevo bloque. Notion API no tiene un método directo 'append_content'.
      // La forma más común es usar 'blocks.children.append'.
      // Primero, obtenemos los bloques de la página para identificar el último bloque o insertamos al inicio.
      // Para este ejercicio, lo simplificaremos asumiendo que se añade un nuevo bloque de párrafo.
      // Si la página es una "página hija" o un item de base de datos, el contenido se adjunta a su propia ID.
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
        await notion.blocks.children.append({
          block_id: page_id, // El ID de la página es también el ID de su bloque principal
          children: [appendBlock],
        });
        console.log(`Contenido añadido a la página ${page_id}.`);
      } catch (appendError: any) {
        console.warn(`Advertencia: No se pudo añadir el contenido al final de la página ${page_id}. Causa: ${appendError.message}.`);
        // No lanzamos un error fatal aquí si la adición de contenido falla,
        // ya que la actualización de propiedades podría haber tenido éxito.
      }
    }

    // Realizar la actualización de propiedades si se solicitaron
    if (properties_to_update) {
      await notion.pages.update(updatePayload);
      console.log(`Propiedades de la página ${page_id} actualizadas exitosamente.`);
    }

    return NextResponse.json({
      status: "success",
      message: `Página de Notion (ID: ${page_id}) actualizada exitosamente.`,
      page_id: page_id,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al actualizar página en Notion (ID: ${page_id}) para user ${userId}:`, e.message);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo actualizar la página en Notion.`;
    if (e.code === 'object_not_found') {
        errorMessage = `Error al actualizar la página en Notion: La página con ID "${page_id}" no fue encontrada o no tienes acceso.`
    } else if (e.code === 'validation_error') {
        errorMessage = `Error de validación al actualizar la página en Notion: ${e.message}. Revisa los IDs de las propiedades o el formato de los valores.`
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}