// app/api/integrations/facebook/listManagedPages/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const FACEBOOK_GRAPH_API_VERSION = 'v19.0';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // Necesitamos el token de usuario
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Por favor, conecta Facebook con los permisos adecuados." }, { status: 200 });
    }

    const userAccessToken = connectionData.access_token;

    // Obtener la lista de páginas que el usuario gestiona
    const pagesResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/me/accounts`, // Endpoint para listar páginas gestionadas por el usuario
      {
        params: {
          access_token: userAccessToken,
          fields: 'id,name,category,access_token,instagram_business_account', // Solicitar 'access_token' de la página
        },
      }
    );

    const pages = pagesResponse.data.data; // Array de objetos de página

    const formattedPages = pages.map((page: any) => ({
      id: page.id,
      name: page.name,
      category: page.category,
      // Nota: El access_token devuelto aquí es un token de página, que puedes usar directamente.
      // Puedes optar por guardarlo en la DB o usarlo sobre la marcha si es de larga duración.
      // Para simplificar, solo lo devolvemos aquí. Si necesitas persistencia de token de página,
      // el callback de Facebook debería obtenerlo y guardarlo como un registro separado.
      page_access_token: page.access_token, // Este es el token de la página, crucial para acciones futuras
      instagram_business_account_id: page.instagram_business_account?.id || null, // ID de la cuenta de Instagram si está vinculada
    }));

    console.log(`Páginas de Facebook gestionadas para el usuario ${userId} listadas exitosamente. Cantidad: ${formattedPages.length}`);

    return NextResponse.json({
      status: "success",
      message: `Páginas de Facebook gestionadas listadas exitosamente.`,
      pages: formattedPages,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al listar páginas de Facebook para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudieron listar las páginas de Facebook.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener 'pages_show_list'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}