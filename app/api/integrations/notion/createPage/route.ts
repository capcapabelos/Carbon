import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';

// ⚠️ IMPORTANTE: ESTA ES UNA SIMULACIÓN. 
// Usted debe usar o implementar un conversor de Markdown a la estructura JSON de bloques de Notion.
// Un conversor real debe manejar # (h1), ## (h2), *, 1., **, etc.
const markdownToNotionBlocks = (markdownText: string): any[] => {
    if (!markdownText || markdownText.trim() === '') return [];

    // Lógica de conversión rudimentaria para demostración (REEMPLAZAR CON LÓGICA COMPLETA):
    const trimmedText = markdownText.trim();
    
    // 1. Encabezados (H1, H2, H3)
    if (trimmedText.startsWith('### ')) {
        return [{
            object: 'block',
            type: 'heading_3',
            heading_3: { rich_text: [{ type: 'text', text: { content: trimmedText.substring(4) } }] },
        }];
    }
    if (trimmedText.startsWith('## ')) {
        return [{
            object: 'block',
            type: 'heading_2',
            heading_2: { rich_text: [{ type: 'text', text: { content: trimmedText.substring(3) } }] },
        }];
    }
    if (trimmedText.startsWith('# ')) {
        return [{
            object: 'block',
            type: 'heading_1',
            heading_1: { rich_text: [{ type: 'text', text: { content: trimmedText.substring(2) } }] },
        }];
    }
    // 2. Listas con viñetas
    if (trimmedText.startsWith('* ') || trimmedText.startsWith('- ')) {
        return [{
            object: 'block',
            type: 'bulleted_list_item',
            bulleted_list_item: { rich_text: [{ type: 'text', text: { content: trimmedText.substring(2) } }] },
        }];
    }
    // 3. Párrafo por defecto (maneja negritas/cursivas simples, si el ML las genera como Rich Text)
    return [{
        object: 'block',
        type: 'paragraph',
        paragraph: { 
            // NOTA: Para Markdown de negritas/cursivas DENTRO del texto, 
            // necesitará una librería de conversión (ej: remark) para procesar rich_text.
            rich_text: [{ 
                type: 'text', 
                text: { content: trimmedText } 
            }], 
        },
    }];
};


export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { title, content, parent_id, is_database_item = false, properties } = await req.json();

  if (!title || typeof title !== 'string' || title.trim() === '') {
    return NextResponse.json({ status: "error", message: "The page title is required." }, { status: 400 });
  }
  
  // 1. NORMALIZACIÓN DEL CONTENIDO: 
  // Aseguramos que contentArray sea un array de strings, eliminando entradas vacías.
  const contentArray: string[] = Array.isArray(content) 
    ? content.filter(item => typeof item === 'string' && item.trim() !== '')
    : (content && typeof content === 'string' ? [content] : []);


  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, workspace_id, bot_id')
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

    let parent: any;
    if (parent_id) {
      if (is_database_item) {
        parent = { database_id: parent_id };
      } else {
        parent = { page_id: parent_id };
      }
    } else {
        return NextResponse.json({ status: "error", message: "To create a page in Notion, I need the ID of the parent page or database. Please specify where you want to create it." }, { status: 400 });
    }

    // 2. CONVERSIÓN A BLOQUES DE NOTION: 
    // Usamos flatMap con el conversor para crear un array de bloques.
    // flatMap es útil si un solo string de Markdown puede generar múltiples bloques (ej. una lista larga).
    const children = contentArray.flatMap(markdownText => markdownToNotionBlocks(markdownText)); 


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
      children: children, // ✅ Usamos el array de bloques convertidos y formateados
    };

    // ... (Lógica para manejar propiedades y items de base de datos)
    if (is_database_item && properties) {
        createPagePayload.properties = properties;
    } else if (properties) {
        console.warn("Properties provided for a non-database item page. They will be ignored or an attempt will be made to map them to content.");
    }
    
    if (is_database_item && properties && properties.title) {
        createPagePayload.properties.title = properties.title;
    }
    // -----------------------------------------------------------------

    const response = await notion.pages.create(createPagePayload);

    console.log(`Notion page "${title}" created successfully for user ${userId}. ID: ${response.id}`);

    // ⭐ SURGICAL CORRECTION: Build the page URL directly using the ID.
    // The public Notion URL always follows this pattern.
    const pageUrl = `https://www.notion.so/${response.id.replace(/-/g, '')}`;


    return NextResponse.json({
      status: "success",
      message: `Page "${title}" created successfully in Notion!`,
      page_id: response.id,
      page_url: pageUrl, 
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error creating page in Notion for user ${userId}:`, e.message);
    let errorMessage = `Unexpected error: ${e.message}. Could not create the page in Notion.`;
    if (e.code === 'object_not_found' || e.code === 'validation_error') {
        errorMessage = `Error creating the page in Notion: ${e.message}. Ensure the parent ID (page or database) is correct and you have permissions.`
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}