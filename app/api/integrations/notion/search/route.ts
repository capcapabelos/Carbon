// app/api/integrations/notion/search/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';
import { SearchParameters } from '@notionhq/client/build/src/api-endpoints';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query');
  // Aseguramos que filter_property sea string o null para el uso posterior
  const filter_property = searchParams.get('filter_property'); 

  if (!query || typeof query !== 'string' || query.trim() === '') {
    return NextResponse.json({ status: "error", message: "La consulta de búsqueda es obligatoria." }, { status: 400 });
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

    const searchPayload: SearchParameters = {
      query: query,
      sort: {
        direction: 'descending',
        timestamp: 'last_edited_time',
      },
    };

    // ⭐ CORRECCIÓN QUIRÚRGICA: Solo aplica el filtro si filter_property es 'page' o 'database'
    if (filter_property === 'page' || filter_property === 'database') {
      searchPayload.filter = {
        property: 'object', // Esto ya lo corregimos a 'object'
        value: filter_property, // El valor será 'page' o 'database'
      };
    }
    // Si filter_property es null (no enviado por el LLM) o 'all', no se añade el filtro,
    // y la búsqueda de Notion buscará en todos los tipos de objetos por defecto.

    const response = await notion.search(searchPayload);

    const results = response.results.map((item: any) => ({
      id: item.id,
      title: item.object === 'page'
             ? item.properties?.title?.title?.[0]?.plain_text || item.properties?.title?.title?.[0]?.text?.content // Mejorado para capturar el título correctamente
             : item.object === 'database'
               ? item.title?.[0]?.plain_text // Título de base de datos
               : `[${item.object} sin título]`, // Fallback
      object_type: item.object,
      url: item.url,
      last_edited_time: item.last_edited_time,
    }));

    console.log(`Búsqueda en Notion para "${query}" (tipo: ${filter_property || 'all'}) exitosa. Encontrados ${results.length} resultados.`);

    return NextResponse.json({
      status: "success",
      message: `Búsqueda completada en Notion. ${results.length} resultados encontrados.`,
      results,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al buscar en Notion para user ${userId}:`, e.message);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo realizar la búsqueda en Notion.`;
    if (e.code === 'unauthorized' || e.code === 'access_token_not_found') {
        errorMessage = `Error de autenticación con Notion. Por favor, asegúrate de que tu conexión está activa y tienes permisos de búsqueda.`;
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}