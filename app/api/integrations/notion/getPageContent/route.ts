// app/api/integrations/notion/getPageContent/route.ts
import { NextResponse } from 'next/server';
import { supabase } from '@/lib/token-db';
import { Client as NotionClient, isFullBlock } from '@notionhq/client';
import { BlockObjectResponse } from '@notionhq/client/build/src/api-endpoints';

// ----------------------------------------------------------------------------------
// ⭐ FUNCIÓN AUXILIAR: Conversión de Bloques a Texto/Markdown
// ----------------------------------------------------------------------------------
// Se restringe a BlockObjectResponse para evitar errores de tipado con PageObjectResponse
const blockToText = (block: BlockObjectResponse): string => {
    // Definimos un manejador genérico para bloques basados en rich_text con tipado seguro
    const getRichText = (b: any) => {
        if (!b || !b.rich_text) return '';
        return b.rich_text.map((rt: any) => rt.plain_text).join('');
    };

    let content = "";
    
    // Al ser block de tipo BlockObjectResponse, .type siempre existe
    switch (block.type) {
        case 'paragraph':
            content = getRichText(block.paragraph) + '\n';
            break;
        case 'heading_1':
            content = `# ${getRichText(block.heading_1)}\n`;
            break;
        case 'heading_2':
            content = `## ${getRichText(block.heading_2)}\n`;
            break;
        case 'heading_3':
            content = `### ${getRichText(block.heading_3)}\n`;
            break;
        case 'bulleted_list_item':
            content = `* ${getRichText(block.bulleted_list_item)}\n`;
            break;
        case 'numbered_list_item':
            content = `1. ${getRichText(block.numbered_list_item)}\n`;
            break;
        case 'to_do':
            const checked = block.to_do.checked ? '[x]' : '[ ]';
            content = `${checked} ${getRichText(block.to_do)}\n`;
            break;
        case 'callout':
            content = `> 💡 ${getRichText(block.callout)}\n`;
            break;
        case 'quote':
            content = `> ${getRichText(block.quote)}\n`;
            break;
        case 'code':
            const codeText = block.code.rich_text?.map((rt: any) => rt.plain_text).join('') || '';
            content = `\`\`\`${block.code.language || ''}\n${codeText}\n\`\`\`\n`;
            break;
        case 'image':
            const caption = getRichText(block.image);
            content = `[Image]${caption ? ` - ${caption}` : ''}\n`;
            break;
        case 'link_preview':
            content = `[Link Preview] ${block.link_preview.url}\n`;
            break;
        default:
            content = ''; 
            break;
    }

    return content;
};

// Función para verificar si una cadena parece un UUID de Notion
const isNotionUuid = (str: string): boolean => {
    const cleaned = str.replace(/-/g, '');
    return /^[0-9a-f]{32}$/i.test(cleaned);
};

// ----------------------------------------------------------------------------------
// ⭐ FUNCIÓN PRINCIPAL GET (Ruta de API)
// ----------------------------------------------------------------------------------
export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const page_id = searchParams.get('page_id');

  if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "The page ID/Title is required." }, { status: 400 });
  }

  try {
    // 1. Obtener Token de Acceso de Notion de Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'notion')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Notion connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ 
        status: "error", 
        message: "No Notion connection found for this user. Please connect Notion." 
      }, { status: 200 });
    }

    const notion = new NotionClient({
      auth: connectionData.access_token,
    });

    let targetPageId = page_id;

    // 2. Lógica para manejar Título vs. UUID
    if (!isNotionUuid(page_id)) {
      console.log(`Input "${page_id}" is not a UUID. Searching Notion for a page with this title...`);
      
      const searchResponse = await notion.search({
        query: page_id,
        filter: {
          property: 'object',
          value: 'page', 
        },
        page_size: 1, 
      });

      if (searchResponse.results.length === 0) {
        return NextResponse.json({
          status: "error",
          message: `Error: No se encontró ninguna página de Notion con el título "${page_id}" a la que la integración tenga acceso.`,
        }, { status: 200 });
      }

      targetPageId = searchResponse.results[0].id;
    }

    // 3. Obtener el contenido de la página usando el ID (UUID)
    // Listar hijos del bloque raíz (la página)
    const blocksResponse = await notion.blocks.children.list({
      block_id: targetPageId,
      page_size: 100, 
    });

    let pageContent = "";

    // 4. Iterar sobre los bloques y extraer texto
    for (const block of blocksResponse.results) {
        // ⭐ Clave: isFullBlock valida que el objeto sea BlockObjectResponse completo
        if (isFullBlock(block)) {
            pageContent += blockToText(block);
        }
    }

    if (!pageContent.trim()) {
      pageContent = "No se encontró contenido de texto significativo en esta página.";
    }

    return NextResponse.json({
      status: "success",
      message: "Notion page content successfully retrieved.",
      page_id: targetPageId,
      content: pageContent.trim(),
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving Notion page content (ID: ${page_id}):`, e.message);
    let errorMessage = `Error al recuperar la página: ${e.message}.`;
    
    if (e.code === 'object_not_found') {
      errorMessage = `Error: La página con ID "${page_id}" no se encontró o no tiene permisos.`;
    }

    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}