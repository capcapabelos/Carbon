// app/api/integrations/linkedin/createPost/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const LINKEDIN_API_VERSION = '202405'; // Utiliza la versión más reciente de la API de LinkedIn

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { text_content, visibility = "PUBLIC", target_urn, share_url, image_url, image_base64 } = await req.json();

  if (!text_content && !share_url && !image_url && !image_base64) {
    return NextResponse.json({ status: "error", message: "Se requiere 'text_content', 'share_url', 'image_url' o 'image_base64' para crear un post." }, { status: 400 });
  }
  if ((share_url && image_url) || (share_url && image_base64) || (image_url && image_base64)) {
      return NextResponse.json({ status: "error", message: "Proporciona solo un tipo de contenido multimedia (URL, imagen o video)." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'linkedin')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`LinkedIn connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No LinkedIn connection found for this user. Por favor, conecta LinkedIn." }, { status: 200 });
    }

    const linkedInAccessToken = connectionData.access_token;

    let authorUrn: string;
    if (target_urn) {
      authorUrn = target_urn; // Usar el URN proporcionado (personal o de organización)
    } else {
      // Si no se proporciona target_urn, intentar obtener el URN del perfil personal del usuario conectado
      const profileResponse = await axios.get(
        `https://api.linkedin.com/v2/me`,
        {
          headers: {
            'Authorization': `Bearer ${linkedInAccessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
            'LinkedIn-Version': LINKEDIN_API_VERSION,
          },
        }
      );
      authorUrn = `urn:li:person:${profileResponse.data.id}`;
      console.log(`No target_urn provided, defaulting to personal profile: ${authorUrn}`);
    }

    let assetUrn: string | undefined; // Para imágenes/videos subidos a LinkedIn

    // Subir imagen si se proporciona Base64 o URL
    if (image_base64 || image_url) {
        let uploadUrl: string;
        let uploadHeaders: any = {
            'Authorization': `Bearer ${linkedInAccessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
            'LinkedIn-Version': LINKEDIN_API_VERSION,
        };

        // 1. Solicitar un URL de subida
        const registerUploadResponse = await axios.post(
            `https://api.linkedin.com/v2/assets?action=registerUpload`,
            {
                registerUploadRequest: {
                    owner: authorUrn,
                    recipes: ['urn:li:digitalmediaRecipe:feedshare-image'], // Para imágenes
                    serviceRelationships: [
                        {
                            relationshipType: 'OWNER',
                            identifier: 'urn:li:userGeneratedContent',
                        },
                    ],
                    // Puede especificar los tipos de medios si sabes el formato exacto
                    // digtialMediaAsset: {
                    //   mediaType: 'image/jpeg'
                    // }
                },
            },
            { headers: uploadHeaders }
        );

        uploadUrl = registerUploadResponse.data.value.uploadMechanism['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'].uploadUrl;
        assetUrn = registerUploadResponse.data.value.asset; // Este es el URN del activo que usaremos en el post

        // 2. Subir el contenido real (Base64 o URL remota)
        if (image_base64) {
            console.log(`Subiendo imagen Base64 a LinkedIn para el activo: ${assetUrn}`);
            const base64WithoutPrefix = image_base64.split(',')[1];
            if (!base64WithoutPrefix) {
                throw new Error("Invalid image_base64 format: prefix missing after split.");
            }
            const buffer = Buffer.from(base64WithoutPrefix, 'base64');
            
            await axios.put(uploadUrl, buffer, {
                headers: {
                    'Content-Type': 'application/octet-stream', // LinkedIn espera esto para Base64 directamente
                    'Authorization': `Bearer ${linkedInAccessToken}`,
                    'X-Restli-Protocol-Version': '2.0.0',
                    'LinkedIn-Version': LINKEDIN_API_VERSION,
                },
                maxBodyLength: Infinity, // Importante para archivos grandes
            });
            console.log(`Imagen Base64 subida a LinkedIn exitosamente.`);

        } else if (image_url) {
            console.log(`Subiendo imagen desde URL remota a LinkedIn para el activo: ${assetUrn}`);
            // LinkedIn no tiene un mecanismo directo para "importar de URL" en el mismo paso.
            // La API de `assets` es para subir el *contenido* binario.
            // Si `image_url` es el caso, deberías descargar la imagen primero y luego subirla como base64,
            // O bien, si es un share_url, usar `share_url` en lugar de `image_url`.
            // Para simplificar, si hay `image_url` pero no `image_base64`, tratamos el `image_url` como `share_url`.
            // Si realmente quieres subir la imagen desde una URL:
            // Tendrías que descargarla con Axios: `const imgBuffer = await axios.get(image_url, { responseType: 'arraybuffer' });`
            // y luego usar `axios.put(uploadUrl, imgBuffer.data, ...);`
            // Por ahora, asumiremos que image_url se usará en share_content si no hay base64.
            console.warn("Advertencia: LinkedIn API no soporta subir directamente una imagen desde 'image_url' sin descargarla primero. Usando image_url como 'share_url' si no se proporciona image_base64.");
            share_url = image_url; // Re-asignar para usarlo como share_url en el post
            assetUrn = undefined; // No hay activo subido en este caso
        }
    }

    const postPayload: any = {
      author: authorUrn,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: {
            text: text_content,
          },
          shareMediaCategory: 'NONE', // Por defecto, si no hay media
        },
      },
      visibility: {
        'com.linkedin.ugc.MemberNetworkVisibility': visibility,
      },
    };

    if (share_url) {
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].shareMediaCategory = 'ARTICLE';
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].media = [
        {
          status: 'READY',
          originalUrl: share_url,
        },
      ];
    } else if (assetUrn) {
      // Si se subió una imagen, vincular el asset
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].shareMediaCategory = 'IMAGE';
      postPayload.specificContent['com.linkedin.ugc.ShareContent'].media = [
        {
          status: 'READY',
          media: assetUrn, // Referencia al URN del activo subido
        },
      ];
    }

    const postResponse = await axios.post(
      `https://api.linkedin.com/v2/ugcPosts`, // Endpoint para crear User-Generated Content
      postPayload,
      {
        headers: {
          'Authorization': `Bearer ${linkedInAccessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': LINKEDIN_API_VERSION,
          'Content-Type': 'application/json',
        },
      }
    );

    const postId = postResponse.data.id; // LinkedIn devuelve el URN completo aquí
    console.log(`Post de LinkedIn creado exitosamente para el usuario ${userId}. ID: ${postId}`);

    return NextResponse.json({
      status: "success",
      message: `¡Post de LinkedIn creado exitosamente! ID del post: ${postId}.`,
      linkedin_post_id: postId,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al crear post en LinkedIn para user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo crear el post en LinkedIn.`;
    if (e.response?.data?.error) {
      errorMessage = `Error de la API de LinkedIn: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 'ACCESS_DENIED') {
          errorMessage += ". Permisos insuficientes. Asegúrate de tener los scopes 'w_member_social' o 'w_organization_social'.";
      } else if (e.response.data.error.code === 'INVALID_ARGUMENT') {
          errorMessage += ". Argumento inválido (ej. URN del objetivo no es válido o formato incorrecto).";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}