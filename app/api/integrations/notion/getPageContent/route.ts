import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient, isFullBlock, isFullPage } from '@notionhq/client';
import { BlockObjectResponse, PageObjectResponse } from '@notionhq/client/build/src/api-endpoints';

// Función auxiliar para una conversión básica de bloques a texto/Markdown
// (Necesitarías expandirla para una conversión completa a Markdown, pero cubre lo esencial)
const blockToText = (block: BlockObjectResponse | PageObjectResponse): string => {
  if (!isFullBlock(block) && !isFullPage(block)) {
      return ''; // No procesar bloques parciales
  }

  // Define un manejador genérico para bloques basados en rich_text
  const getRichText = (b: any) => b.rich_text?.map((rt: any) => rt.plain_text).join('') || '';

  let content = "";
  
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
          // Puedes incluir el emoji o ícono si deseas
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
          // Retorna una referencia a la imagen, usando el título si existe
          content = `[Image]${caption ? ` - ${caption}` : ''}\n`;
          break;
      case 'link_preview':
          // Retorna la URL del enlace
          content = `[Link Preview] ${block.link_preview.url}\n`;
          break;
      // Añade más tipos de bloque según sea necesario (e.g., table, divider, embed)
      default:
          //console.log(`Unhandled block type: ${block.type}`);
          content = ''; // Ignorar tipos no manejados
          break;
  }

  return content;
};

// Función para verificar si una cadena parece un UUID de Notion
const isNotionUuid = (str: string): boolean => {
    // Un UUID de Notion puede tener guiones o estar en formato sin guiones (32 caracteres)
    const cleaned = str.replace(/-/g, '');
    return /^[0-9a-f]{32}$/i.test(cleaned);
};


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
    // 1. Obtener Token de Acceso de Notion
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
          value: 'page', // Solo buscamos páginas
        },
        page_size: 1, // Queremos el resultado más relevante
      });

      if (searchResponse.results.length === 0) {
        return NextResponse.json({
          status: "error",
          message: `Error: No se encontró ninguna página de Notion con el título "${page_id}" a la que la integración tenga acceso.`,
        }, { status: 200 });
      }

      // Obtener el ID del primer resultado de búsqueda
      targetPageId = searchResponse.results[0].id;
      console.log(`Found page ID: ${targetPageId}`);
    } else {
        // Si parece un UUID, lo usamos directamente.
        console.log(`Input "${page_id}" is a valid UUID. Using it directly.`);
    }

    // 3. Obtener el contenido de la página usando el ID (UUID)
    // Para obtener el contenido de una página, se usa el endpoint de bloques hijos,
    // donde el page_id actúa como el block_id raíz.
    const blocksResponse = await notion.blocks.children.list({
      block_id: targetPageId,
      page_size: 100, // Ajustar según necesidad
    });

    let pageContent = "";

    // 4. Iterar sobre los bloques y extraer texto
    for (const block of blocksResponse.results) {
        // El helper isFullBlock asegura que tenemos todas las propiedades
        if (isFullBlock(block)) {
            pageContent += blockToText(block);
        }
    }

    if (!pageContent.trim()) {
      pageContent = "No se encontró contenido de texto significativo en esta página, o el formato no está completamente soportado para la extracción actual.";
    }

    console.log(`Notion content for page ${page_id} successfully retrieved.`);

    return NextResponse.json({
      status: "success",
      message: "Notion page content successfully retrieved.",
      page_id: targetPageId,
      content: pageContent.trim(),
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving Notion page content (ID: ${page_id}) for user ${userId}:`, e.message);
    let errorMessage = `Error al recuperar la página: ${e.message}. No se pudo obtener el contenido.`;
    
    // Mejorar los mensajes de error comunes de Notion
    if (e.code === 'object_not_found') {
      errorMessage = `Error al recuperar el contenido: La página o bloque con ID "${page_id}" no se encontró o la integración no tiene acceso.`;
    } else if (e.code === 'validation_error' && e.message.includes('block_id')) {
        // Este error ya debería ser manejado por la lógica de búsqueda, pero como fallback
        errorMessage = `Error de validación: La API de Notion requirió un ID (UUID) y recibió un valor no válido.`;
    }

    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}