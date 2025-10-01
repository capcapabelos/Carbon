// app/api/integrations/notion/createPage/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  // 1. Desestructuración: content debe recibirse como Array<string>
  const { title, content, parent_id, is_database_item = false, properties } = await req.json();

  if (!title || typeof title !== 'string' || title.trim() === '') {
    return NextResponse.json({ status: "error", message: "The page title is required." }, { status: 400 });
  }
  
  // 2. Normalización de content: Aseguramos que sea un array de strings.
  const contentArray: string[] = Array.isArray(content) 
    ? content.filter(item => typeof item === 'string' && item.trim() !== '')
    : (content && typeof content === 'string' ? [content] : []); // Maneja el caso de que el modelo envíe una sola string

  try {
    // (Bloque de conexión a Supabase y NotionClient... sin cambios)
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
  
    // 3. Mapeo a MÚLTIPLES BLOQUES DE NOTION (La Solución)
    const children = contentArray.map((paragraphText) => ({
      object: 'block' as const,
      type: 'paragraph' as const,
      paragraph: {
        rich_text: [{
          type: 'text' as const,
          text: { content: paragraphText },
        }],
      },
    }));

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
      children: children, // ✅ Enviamos el array de múltiples bloques
    };

    if (is_database_item && properties) {
        createPagePayload.properties = properties;
    } else if (properties) {
        console.warn("Properties provided for a non-database item page. They will be ignored or an attempt will be made to map them to content.");
    }
    
    if (is_database_item && properties && properties.title) {
        createPagePayload.properties.title = properties.title;
    }

    const response = await notion.pages.create(createPagePayload);

    console.log(`Notion page "${title}" created successfully for user ${userId}. ID: ${response.id}`);

    // ⭐ SURGICAL CORRECTION: Build the page URL directly using the ID.
    // The public Notion URL always follows this pattern.
    const pageUrl = `https://www.notion.so/${response.id.replace(/-/g, '')}`;


    return NextResponse.json({
      status: "success",
      message: `Page "${title}" created successfully in Notion!`,
      page_id: response.id,
      page_url: pageUrl, // Usamos la URL construida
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