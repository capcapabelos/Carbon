// app/api/integrations/social/reelsScriptWriter/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ RECIBIMOS LOS PARÁMETROS GENÉRICOS DEL MODAL
  const { text, platform, postType } = await req.json();

  // ✅ VALIDAMOS EL PARÁMETRO ESENCIAL ('text' contiene el guion)
  if (!text) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: text (script content).' }, { status: 400 });
  }

  try {
    // La lógica ahora es simple: procesa el guion recibido.
    console.log(`ReelsScriptWriter: Procesando guion para ${platform} para el usuario ${userId}.`);

    const scriptDetails = {
      platform: platform || 'Instagram',
      type: postType || 'Guion de Reel',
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
    console.error('Error in reelsScriptWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error procesando el guion: ${errorMessage}` }, { status: 500 });
  }
}