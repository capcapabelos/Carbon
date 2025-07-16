// app/api/integrations/notion/getPageContent/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const page_id = searchParams.get('page_id');

  if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "El ID de la página es obligatorio." }, { status: 400 });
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

    const blocksResponse = await notion.blocks.children.list({
      block_id: page_id,
      page_size: 100, // Ajusta según la necesidad para páginas muy largas
    });

    let pageContent = "";
    // Iterar sobre los bloques y extraer texto. Esto puede ser complejo si Notion usa muchos tipos de bloques.
    // Aquí se hace una extracción básica de texto.
    for (const block of blocksResponse.results) {
        if ('type' in block) {
            switch (block.type) {
                case 'paragraph':
                case 'heading_1':
                case 'heading_2':
                case 'heading_3':
                case 'bulleted_list_item':
                case 'numbered_list_item':
                case 'to_do':
                case 'callout':
                case 'quote':
                case 'toggle':
                case 'code':
                case 'image': // Para imágenes, podríamos devolver la URL si está disponible
                case 'link_preview': // Para enlaces, podríamos devolver la URL
                    if ((block as any)[block.type].rich_text) {
                        pageContent += (block as any)[block.type].rich_text.map((rt: any) => rt.plain_text).join('') + '\n';
                    } else if (block.type === 'code' && (block as any).code.text) {
                        pageContent += `\`\`\`\n${(block as any).code.text.map((rt: any) => rt.plain_text).join('')}\n\`\`\`\n`;
                    }
                    break;
                // Puedes añadir más casos para otros tipos de bloques si los necesitas
                default:
                    // console.log(`Tipo de bloque no manejado para extracción de contenido: ${block.type}`);
                    break;
            }
        }
    }

    if (!pageContent) {
        pageContent = "No se encontró contenido de texto significativo en esta página, o el formato no es soportado para extracción directa.";
    }

    console.log(`Contenido de Notion para página ${page_id} obtenido exitosamente.`);

    return NextResponse.json({
      status: "success",
      message: "Contenido de la página de Notion obtenido exitosamente.",
      page_id: page_id,
      content: pageContent,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener contenido de página de Notion (ID: ${page_id}) para user ${userId}:`, e.message);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo obtener el contenido de la página de Notion.`;
    if (e.code === 'object_not_found') {
        errorMessage = `Error al obtener el contenido de la página en Notion: La página con ID "${page_id}" no fue encontrada o no tienes acceso.`
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}