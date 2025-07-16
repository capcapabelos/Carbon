// app/api/integrations/facebook/getFacebookPageInsights/route.ts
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
  const metricTypesParam = searchParams.get('metric_types');
  const period = searchParams.get('period') || 'day'; // 'day', 'week', 'days_28', 'lifetime'

  if (!pageId || typeof pageId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID de la página de Facebook es obligatorio para obtener insights." }, { status: 400 });
  }

  const metrics = metricTypesParam ? metricTypesParam.split(',') : ['page_fans', 'page_impressions', 'page_post_engagements'];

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

    // 2. Obtener los insights de la página
    const insightsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${pageId}/insights`,
      {
        params: {
          metric: metrics.join(','),
          period: period,
          access_token: pageAccessToken,
        },
      }
    );

    const insightsData = insightsResponse.data.data;
    const formattedInsights: { [key: string]: number | string } = {};

    insightsData.forEach((item: any) => {
      // Los insights pueden tener múltiples valores por período. Usamos el último.
      formattedInsights[item.name] = item.values[item.values.length - 1].value;
    });

    console.log(`Insights de Facebook para página ${pageId} obtenidos exitosamente para usuario ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `Métricas para la página de Facebook (ID: ${pageId}) obtenidas exitosamente para el período '${period}'.`,
      insights: formattedInsights,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener insights de Facebook para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudieron obtener los insights de la página de Facebook.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener 'pages_read_engagement'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}