// app/api/integrations/instagram/getBusinessProfile/route.ts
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

  if (!facebookPageId || typeof facebookPageId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID de la página de Facebook es obligatorio para obtener el perfil de Instagram Business." }, { status: 400 });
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

    // 1. Obtener el ID de la cuenta de Instagram Business vinculada a la página de Facebook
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
      return NextResponse.json({ status: "error", message: "No se encontró una cuenta de Instagram Business vinculada a la página de Facebook proporcionada. Asegúrate de que la página está conectada a Instagram Business y de tener los permisos correctos." }, { status: 200 });
    }

    // 2. Obtener los detalles del perfil de Instagram Business
    const instagramProfileResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}`,
      {
        params: {
          fields: 'followers_count,media_count,name,username,website,biography,profile_picture_url', // Campos comunes
          access_token: facebookAccessToken,
        },
      }
    );

    const profileData = instagramProfileResponse.data;

    console.log(`Perfil de Instagram Business para usuario ${userId} obtenido exitosamente.`);

    return NextResponse.json({
      status: "success",
      message: `Información del perfil de Instagram Business obtenida exitosamente.`,
      profile: {
        id: profileData.id,
        username: profileData.username,
        name: profileData.name,
        followers_count: profileData.followers_count,
        media_count: profileData.media_count,
        biography: profileData.biography,
        website: profileData.website,
        profile_picture_url: profileData.profile_picture_url,
      },
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener perfil de Instagram Business para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo obtener el perfil de Instagram Business.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Instagram/Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener 'instagram_basic' y que la página está conectada.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}