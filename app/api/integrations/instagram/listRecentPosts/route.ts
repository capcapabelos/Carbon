// app/api/integrations/instagram/listRecentPosts/route.ts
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
  const facebookPageId = searchParams.get('facebook_page_id');
  const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit') as string, 10) : 10;

  if (!facebookPageId || typeof facebookPageId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID de la página de Facebook es obligatorio para listar posts de Instagram." }, { status: 400 });
  }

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

    // 2. Listar los posts recientes del feed de Instagram
    const mediaResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}/media`,
      {
        params: {
          fields: 'id,caption,media_type,media_url,permalink,timestamp,thumbnail_url,comments_count,like_count', // Campos relevantes
          access_token: facebookAccessToken,
          limit: limit,
        },
      }
    );

    const posts = mediaResponse.data.data.map((post: any) => ({
      id: post.id,
      caption: post.caption,
      media_type: post.media_type,
      media_url: post.media_url,
      permalink: post.permalink,
      timestamp: post.timestamp,
      thumbnail_url: post.thumbnail_url || null, // Para videos
      comments_count: post.comments_count,
      like_count: post.like_count,
    }));

    console.log(`Posts recientes de Instagram para usuario ${userId} listados exitosamente. Cantidad: ${posts.length}`);

    return NextResponse.json({
      status: "success",
      message: `Posts recientes de Instagram listados exitosamente.`,
      posts,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al listar posts de Instagram para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudieron listar los posts de Instagram.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Instagram/Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes o el ID de la página es incorrecto. Asegúrate de tener 'instagram_basic' y 'pages_read_engagement'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}