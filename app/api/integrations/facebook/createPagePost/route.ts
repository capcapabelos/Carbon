// app/api/integrations/facebook/createPagePost/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';
import FormData from 'form-data'; // Para manejar la subida de imágenes si aplica

const FACEBOOK_GRAPH_API_VERSION = 'v19.0';

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { page_id, message, link_url, image_url, video_url, image_base64 } = await req.json();

  if (!page_id || typeof page_id !== 'string' || page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "El ID de la página de Facebook es obligatorio para crear un post." }, { status: 400 });
  }
  if (!message && !link_url && !image_url && !video_url && !image_base64) {
    return NextResponse.json({ status: "error", message: "Se requiere 'message', 'link_url', 'image_url', 'video_url' o 'image_base64' para crear un post." }, { status: 400 });
  }
  // Validación para no tener conflictos en el tipo de post
  if ((image_url && video_url) || (image_url && image_base64) || (video_url && image_base64)) {
      return NextResponse.json({ status: "error", message: "Proporciona solo un tipo de medio (URL de imagen, URL de video o Base64 de imagen)." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // El token de usuario para obtener tokens de página
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Por favor, conecta Facebook." }, { status: 200 });
    }

    const userAccessToken = connectionData.access_token;

    // 1. Obtener el token de acceso de la página (page_access_token)
    // Este token de página es necesario para realizar acciones en nombre de la página.
    // Es posible que el token de usuario no tenga permisos directos de publicación en la página.
    const pageAccessTokenResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}`,
      {
        params: {
          fields: 'access_token',
          access_token: userAccessToken, // Usamos el token de usuario para obtener el de la página
        },
      }
    );

    const pageAccessToken = pageAccessTokenResponse.data.access_token;

    if (!pageAccessToken) {
        return NextResponse.json({ status: "error", message: "No se pudo obtener el token de acceso para la página de Facebook. Asegúrate de tener los permisos 'pages_show_list' y 'pages_manage_posts'." }, { status: 200 });
    }

    let postUrl: string = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/feed`; // Por defecto para posts de texto o enlace
    let postParams: any = {
      message: message,
      access_token: pageAccessToken,
    };

    if (link_url) {
      postParams.link = link_url;
    }

    // Manejo de imágenes (URL o Base64) y videos
    if (image_base64) {
        // Subir imagen Base64 primero, luego publicarla
        console.log(`Subiendo imagen Base64 para Facebook Page ${page_id}...`);
        const base64WithoutPrefix = image_base64.split(',')[1];
        if (!base64WithoutPrefix) {
            throw new Error("Invalid image_base64 format: prefix missing after split.");
        }

        const buffer = Buffer.from(base64WithoutPrefix, 'base64');
        const formData = new FormData();
        formData.append('source', buffer, { filename: 'image.png', contentType: 'image/png' });
        formData.append('access_token', pageAccessToken);
        if (message) formData.append('message', message);

        const uploadPhotoResponse = await axios.post(
            `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/photos`,
            formData,
            {
                headers: {
                    ...formData.getHeaders(),
                },
            }
        );
        postParams.attached_media = [{ media_fbid: uploadPhotoResponse.data.id }]; // Adjuntar la foto subida
        postUrl = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/feed`; // Publicar en el feed de la página
    } else if (image_url) {
      postUrl = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/photos`; // Endpoint para fotos
      postParams.url = image_url;
      if (message) postParams.caption = message; // En fotos, el mensaje es 'caption'
    } else if (video_url) {
      postUrl = `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${page_id}/videos`; // Endpoint para videos
      postParams.file_url = video_url;
      if (message) postParams.description = message; // En videos, el mensaje es 'description'
    }

    const postResponse = await axios.post(postUrl, postParams);

    const postId = postResponse.data.id;
    console.log(`Post de Facebook creado exitosamente en página ${page_id} para el usuario ${userId}. ID: ${postId}`);

    return NextResponse.json({
      status: "success",
      message: `¡Post de Facebook creado exitosamente! ID del post: ${postId}.`,
      facebook_post_id: postId,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al crear post en Facebook para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo crear el post en Facebook.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes. Asegúrate de que la cuenta de Facebook y la página tienen todos los permisos requeridos (pages_manage_posts).";
      } else if (e.response.data.error.code === 100) {
          errorMessage += ". Datos inválidos (ej. URL de imagen/video no válida o no accesible).";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}