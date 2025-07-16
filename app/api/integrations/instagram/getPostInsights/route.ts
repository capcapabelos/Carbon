// app/api/integrations/instagram/getPostInsights/route.ts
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
  const instagramMediaId = searchParams.get('instagram_media_id');
  const facebookPageId = searchParams.get('facebook_page_id');
  const metricTypesParam = searchParams.get('metric_types');

  if (!instagramMediaId || typeof instagramMediaId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID del post de Instagram (instagram_media_id) es obligatorio." }, { status: 400 });
  }
  if (!facebookPageId || typeof facebookPageId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID de la página de Facebook es obligatorio." }, { status: 400 });
  }

  const metrics = metricTypesParam ? metricTypesParam.split(',') : ['likes', 'comments_count', 'reach', 'impressions'];

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'facebook') // Asume que el token de Instagram se obtiene a través de la conexión de Facebook
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection (for Instagram) not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Por favor, conecta Facebook." }, { status: 200 });
    }

    const facebookAccessToken = connectionData.access_token;

    // 1. Obtener el ID de la cuenta de Instagram Business
    const pageDetailsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${facebookPageId}`,
      {
        params: {
          fields: 'instagram_business_account',
          access_token: facebookAccessToken,
        },
      }
    );

    const instagramBusinessAccountId = pageDetailsResponse.data.instagram_business_account?.id;

    if (!instagramBusinessAccountId) {
      return NextResponse.json({ status: "error", message: "No se encontró una cuenta de Instagram Business vinculada a la página de Facebook proporcionada." }, { status: 200 });
    }

    // 2. Obtener los insights del media
    const insightsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramMediaId}/insights`,
      {
        params: {
          metric: metrics.join(','),
          access_token: facebookAccessToken,
        },
      }
    );

    const insightsData = insightsResponse.data.data;
    const formattedInsights: { [key: string]: number | string } = {};

    insightsData.forEach((item: any) => {
      formattedInsights[item.name] = item.values[0].value;
    });

    console.log(`Insights de Instagram para media ${instagramMediaId} obtenidos exitosamente para usuario ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `Métricas para el post de Instagram (ID: ${instagramMediaId}) obtenidas exitosamente.`,
      insights: formattedInsights,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener insights de Instagram para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudieron obtener los insights del post de Instagram.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Instagram/Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes o el media ID es incorrecto. Asegúrate de tener 'instagram_manage_insights' o 'pages_read_engagement'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}