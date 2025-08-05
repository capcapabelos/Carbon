// app/api/integrations/social/xPostGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  let body;
  try {
    body = await req.json(); // Intentamos leer el JSON del cuerpo
    console.log('API (xPostGenerator) - Cuerpo de la petición recibido:', body); // ¡AÑADE ESTO!
  } catch (parseError: any) {
    console.error('API (xPostGenerator) - Error al parsear JSON del cuerpo:', parseError);
    return NextResponse.json({ status: "error", message: 'Invalid JSON body.' }, { status: 400 });
  }

  // Ahora desestructuramos de 'body' después de haberlo leído exitosamente
  const {
    title,
    description,
    platform,
    post_text,
    media_url,
    image_base64,
    post_type,
  } = body;


  // Validaciones (estas son las que están fallando, pero la causa es que los valores son 'undefined')
  if (!platform || !post_text) {
    // Este console.error se activa cuando platform o post_text son undefined
    // Lo más importante es el console.log de 'body' de arriba para ver qué llegó.
    console.error('API (xPostGenerator) - Falta parámetro requerido. Valores:', { platform, post_text });
    return NextResponse.json({
      status: "error",
      message: 'Missing required parameters: "platform" and "post_text".'
    }, { status: 400 });
  }

  try {
    // ... (El resto de tu lógica para generar el post) ...
    console.log(`XPostGenerator: Generando post para ${platform}:`);
    console.log(`Título: ${title || 'N/A'}`);
    console.log(`Descripción: ${description || 'N/A'}`);
    console.log(`Texto del Post: ${post_text}`);
    console.log(`URL de Media: ${media_url || 'N/A'}`);
    console.log(`Imagen Base64 (presente): ${!!image_base64}`);
    console.log(`Tipo de Post: ${post_type || 'N/A'}`);

    return NextResponse.json({
      status: "success",
      message: `Publicación para ${platform} generada con éxito.`,
      action_details: {
        platform: platform,
        text: post_text.substring(0, Math.min(post_text.length, 150)) + (post_text.length > 150 ? '...' : ''),
        title: title || 'N/A',
        description: description || 'N/A',
        mediaUrl: media_url || (image_base64 ? 'Imagen adjunta' : 'N/A'),
        postType: post_type || 'N/A',
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('API (xPostGenerator) - Error en la lógica de generación:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el post para la red social: ${errorMessage}` }, { status: 500 });
  }
}