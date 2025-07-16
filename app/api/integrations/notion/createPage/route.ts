// app/api/integrations/notion/createPage/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { title, content, parent_id, is_database_item = false, properties } = await req.json();

  if (!title || typeof title !== 'string' || title.trim() === '') {
    return NextResponse.json({ status: "error", message: "El título de la página es obligatorio." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, workspace_id, bot_id') // Asegúrate de seleccionar workspace_id y bot_id si los necesitas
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

    let parent: any;
    if (parent_id) {
      if (is_database_item) {
        parent = { database_id: parent_id };
      } else {
        parent = { page_id: parent_id };
      }
    } else {
        // Esta validación ya la hace el LLM gracias a la herramienta, pero se mantiene como doble chequeo.
        return NextResponse.json({ status: "error", message: "Para crear una página en Notion, necesito el ID de la página o base de datos padre. Por favor, especifica dónde quieres crearla." }, { status: 400 });
    }

    const children = content ? [{
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [{
          type: 'text',
          text: { content: content },
        }],
      },
    }] : [];

    const createPagePayload: any = {
      parent: parent,
      properties: {
        title: [
          {
            text: {
              content: title,
            },
          },
        ],
      },
      children: children,
    };

    if (is_database_item && properties) {
        createPagePayload.properties = properties;
    } else if (properties) {
        console.warn("Propiedades proporcionadas para una página que no es un ítem de base de datos. Se ignorarán o se intentará mapear a contenido.");
    }
    
    if (is_database_item && properties && properties.title) {
        createPagePayload.properties.title = properties.title;
    }

    const response = await notion.pages.create(createPagePayload);

    console.log(`Página de Notion "${title}" creada exitosamente para el usuario ${userId}. ID: ${response.id}`);

    // ⭐ CORRECCIÓN QUIRÚRGICA: Construir la URL de la página correctamente.
    // La API devuelve response.url para páginas (no necesariamente en la respuesta de create,
    // pero sí cuando se consulta una página existente). Aquí, si la URL no viene, la construimos.
    const pageUrl = response.url || `https://www.notion.so/${response.id.replace(/-/g, '')}`;


    return NextResponse.json({
      status: "success",
      message: `¡Página "${title}" creada exitosamente en Notion!`,
      page_id: response.id,
      page_url: pageUrl, // Usamos la URL construida/obtenida
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al crear página en Notion para user ${userId}:`, e.message);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo crear la página en Notion.`;
    if (e.code === 'object_not_found' || e.code === 'validation_error') {
        errorMessage = `Error al crear la página en Notion: ${e.message}. Asegúrate de que el ID del padre (página o base de datos) es correcto y tienes permisos.`
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}