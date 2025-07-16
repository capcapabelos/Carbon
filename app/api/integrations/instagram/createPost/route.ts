// app/api/integrations/instagram/createPost/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios'; // Usaremos Axios para simplificar las peticiones HTTP
import FormData from 'form-data'; // Para manejar la subida de imágenes

// Constantes para la API de Facebook Graph (donde reside Instagram Business API)
const FACEBOOK_GRAPH_API_VERSION = 'v19.0'; // Asegúrate de usar la última versión estable

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { facebook_page_id, media_url, caption, is_video = false, image_base64 } = await req.json();

  if (!facebook_page_id || typeof facebook_page_id !== 'string' || facebook_page_id.trim() === '') {
    return NextResponse.json({ status: "error", message: "El ID de la página de Facebook es obligatorio para crear un post en Instagram." }, { status: 400 });
  }
  if (!media_url && !image_base64) {
    return NextResponse.json({ status: "error", message: "Se requiere 'media_url' o 'image_base64' para crear un post en Instagram." }, { status: 400 });
  }
  if (media_url && image_base64) {
      return NextResponse.json({ status: "error", message: "Proporciona solo 'media_url' O 'image_base64', no ambos." }, { status: 400 });
  }
  if (is_video && !media_url) {
      return NextResponse.json({ status: "error", message: "Para subir un video, 'media_url' es obligatorio (image_base64 no es compatible con videos)." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // Este es el token de Facebook que te da acceso a las páginas
      .eq('user_id', userId)
      .eq('service_type', 'facebook') // Asume que el token de Instagram se obtiene a través de la conexión de Facebook
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection (for Instagram) not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Por favor, conecta Facebook (incluye permisos de Instagram)." }, { status: 200 });
    }

    const facebookAccessToken = connectionData.access_token;

    // 1. Obtener el ID de la cuenta de Instagram Business vinculada a la página de Facebook
    const pageDetailsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${facebook_page_id}`,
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

    let creationId: string;

    if (image_base64) {
        // Opción 1: Subir imagen Base64
        console.log(`Subiendo imagen Base64 a Instagram para usuario ${userId}...`);
        const base64WithoutPrefix = image_base64.split(',')[1];
        if (!base64WithoutPrefix) {
            throw new Error("Invalid image_base64 format: prefix missing after split.");
        }

        const buffer = Buffer.from(base64WithoutPrefix, 'base64');
        const formData = new FormData();
        formData.append('image', buffer, { filename: 'image.png', contentType: 'image/png' }); // Tipo genérico, puedes inferirlo mejor
        formData.append('access_token', facebookAccessToken);
        if (caption) {
            formData.append('caption', caption);
        }

        const uploadResponse = await axios.post(
            `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}/media`,
            formData,
            {
                headers: {
                    ...formData.getHeaders(),
                },
            }
        );
        creationId = uploadResponse.data.id;
        console.log('Imagen Base64 subida, creation_id:', creationId);

    } else {
        // Opción 2: Usar media_url
        console.log(`Creando media object para Instagram con URL para usuario ${userId}...`);
        const mediaCreationParams: any = {
            access_token: facebookAccessToken,
            caption: caption,
        };

        if (is_video) {
            mediaCreationParams.video_url = media_url;
            mediaCreationParams.media_type = 'VIDEO';
            mediaCreationParams.is_carousel_item = false; // Solo para videos individuales
        } else {
            mediaCreationParams.image_url = media_url;
        }

        const mediaCreationResponse = await axios.post(
            `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}/media`,
            mediaCreationParams
        );
        creationId = mediaCreationResponse.data.id;
        console.log('Media object creado, creation_id:', creationId);
    }

    if (!creationId) {
      throw new Error("No se pudo obtener el 'creation_id' para el post de Instagram.");
    }

    // 2. Publicar el post
    // ⭐ CORRECCIÓN QUIRÚRGICA: Cambiar console(...) a console.log(...)
    console.log(`Publicando post en Instagram para usuario ${userId} con creation_id: ${creationId}...`);
    const publishResponse = await axios.post(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramBusinessAccountId}/media_publish`,
      {
        creation_id: creationId,
        access_token: facebookAccessToken,
      }
    );

    const postId = publishResponse.data.id;
    console.log(`Post de Instagram creado exitosamente para el usuario ${userId}. ID: ${postId}`);

    // Opcional: Esperar a que el post termine de procesarse (útil para videos)
    if (is_video) {
        console.log("Esperando que el video termine de procesarse en Instagram...");
        let status = '';
        let retries = 0;
        const maxRetries = 10;
        const delay = 3000; // 3 segundos

        while (status !== 'FINISHED' && status !== 'FAILED' && retries < maxRetries) {
            await new Promise(resolve => setTimeout(resolve, delay));
            const statusResponse = await axios.get(
                `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${creationId}`,
                {
                    params: {
                        fields: 'status_code',
                        access_token: facebookAccessToken,
                    },
                }
            );
            status = statusResponse.data.status_code;
            console.log(`Estado de procesamiento de video: ${status}`);
            retries++;
        }

        if (status === 'FAILED') {
            console.warn(`Advertencia: El procesamiento del video en Instagram falló.`);
            return NextResponse.json({ status: "warning", message: `Post creado, pero el procesamiento del video en Instagram falló. ID del post: ${postId}.` }, { status: 200 });
        }
    }


    return NextResponse.json({
      status: "success",
      message: `¡Post de Instagram creado exitosamente! ID del post: ${postId}.`,
      instagram_post_id: postId,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al crear post en Instagram para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo crear el post en Instagram.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de Instagram/Facebook: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 100 && e.response.data.error.error_subcode === 33) {
          errorMessage += ". La URL del medio podría no ser válida o no accesible públicamente, o el formato es incorrecto.";
      } else if (e.response.data.error.code === 200) {
          errorMessage += ". Permisos insuficientes. Asegúrate de que la cuenta de Facebook y la página tienen todos los permisos requeridos (pages_manage_posts, instagram_content_publish, etc.).";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}