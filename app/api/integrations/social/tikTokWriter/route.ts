// app/api/integrations/social/tikTokWriter/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ RECIBIMOS LOS PARÁMETROS GENÉRICOS DEL MODAL
  const { text, platform, postType } = await req.json();

  // ✅ VALIDAMOS LOS PARÁMETROS ESENCIALES
  if (!text || !platform) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: text (script content), platform.' }, { status: 400 });
  }

  try {
    console.log(`TikTokWriter: Procesando guion para ${platform} para el usuario ${userId}.`);

    const scriptDetails = {
      platform: platform,
      type: postType || 'Guion de Video',
      script: text,
    };

    return NextResponse.json({
      status: "success",
      message: `Guion para ${platform} procesado con éxito.`,
      action_details: {
        processed_script: scriptDetails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in tikTokWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error procesando el guion: ${errorMessage}` }, { status: 500 });
  }
}