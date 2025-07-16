// app/api/integrations/facebook/getFacebookPageDetails/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const FACEBOOK_GRAPH_API_VERSION = 'v19.0';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const pageId = searchParams.get('page_id');

  if (!pageId || typeof pageId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID de la página de Facebook es obligatorio para obtener detalles." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // El token de usuario
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Por favor, conecta Facebook." }, { status: 200 });
    }

    const userAccessToken = connectionData.access_token;

    // 1. Obtener el token de acceso de la página
    // No siempre es necesario para leer detalles básicos si el token de usuario ya tiene los permisos.
    // Pero es una buena práctica para asegurar que operamos como la página.
    const pageAccessTokenResponse = await axios.get(
        `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${pageId}`,
        {
            params: {
                fields: 'access_token',
                access_token: userAccessToken,
            },
        }
    );
    const pageAccessToken = pageAccessTokenResponse.data.access_token;

    if (!pageAccessToken) {
        return NextResponse.json({ status: "error", message: "No se pudo obtener el token de acceso para la página de Facebook. Asegúrate de tener los permisos 'pages_show_list'." }, { status: 200 });
    }


    // 2. Obtener los detalles de la página
    const pageDetailsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${pageId}`,
      {
        params: {
          fields: 'id,name,about,category,fan_count,link,website,has_whatsapp_business_number,instagram_business_account', // Campos relevantes
          access_token: pageAccessToken, // Usamos el token de la página
        },
      }
    );

    const pageDetails = pageDetailsResponse.data;

    console.log(`Detalles de la página de Facebook ${pageId} obtenidos exitosamente para usuario ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `Detalles de la página de Facebook (ID: ${pageId}) obtenidos exitosamente.`,
      page: {
        id: pageDetails.id,
        name: pageDetails.name,
        about: pageDetails.about || null,
        category: pageDetails.category || null,
        fan_count: pageDetails.fan_count || 0, // 'likes' ahora es 'fan_count'
        link: pageDetails.link || null,
        website: pageDetails.website || null,
        has_whatsapp_business_number: pageDetails.has_whatsapp_business_number || false,
        instagram_business_account_id: pageDetails.instagram_business_account?.id || null,
      },
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener detalles de Facebook para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudieron obtener los detalles de la página de Facebook.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener 'pages_show_list' o 'pages_read_engagement'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}