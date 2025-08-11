// app/api/integrations/social/xPostGenerator/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing.' }, { status: 401 });
  }

  // ✅ RECIBIMOS LOS PARÁMETROS CORRECTOS (camelCase)
  const { platform, text, mediaUrl, postType } = await req.json();

  console.log('API (xPostGenerator) - Cuerpo de la petición recibido:', { platform, text, mediaUrl, postType });

  // ✅ VALIDAMOS LOS NUEVOS PARÁMETROS
  if (!platform || !text) {
    console.log('API (xPostGenerator) - Falta parámetro requerido. Valores:', { platform, text });
    return NextResponse.json({ status: "error", message: 'Missing required parameters: "platform" and "text".' }, { status: 400 });
  }

  try {
    console.log(`xPostGenerator: Procesando post para ${platform} para el usuario ${userId}.`);

    const postDetails = {
      platform,
      text,
      mediaUrl: mediaUrl || 'No media URL provided.',
      type: postType || 'Tweet',
    };

    return NextResponse.json({
      status: "success",
      message: `Post para ${platform} procesado con éxito.`,
      action_details: {
        processed_post: postDetails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in xPostGenerator:', error.message || error);
    return NextResponse.json({ status: "error", message: `Error procesando el post: ${error.message || 'Unknown error.'}` }, { status: 500 });
  }
}