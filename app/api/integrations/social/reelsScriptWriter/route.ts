// app/api/integrations/social/reelsScriptWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { brand_or_product, video_theme, call_to_action, target_audience } = await req.json();

  if (!brand_or_product || !video_theme) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: brand_or_product, video_theme.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un guion viral para videos de Reels (Instagram).
    console.log(`ReelsScriptWriter: Creando guion de Reels para "${brand_or_product}" con tema "${video_theme}".`);

    const reelsScript = {
      opening_hook: `(Música pegadiza) 🤯 ¿Sabías esto sobre ${brand_or_product}?`,
      content_segment: `Muestra visualmente cómo ${brand_or_product} se relaciona con "${video_theme}". Usa transiciones rápidas y texto en pantalla.`,
      call_to_action_overlay: call_to_action || `¡Síguenos para más tips!`,
      hashtags: [`#${brand_or_product.replace(/\s/g, '')}`, `#ReelsViral`, `#${video_theme.replace(/\s/g, '')}`],
      notes: target_audience ? `Piensa en el ${target_audience} al grabar.` : 'Mantén el video dinámico y visualmente atractivo.',
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Guion viral de Reels generado con éxito para "${brand_or_product}".`,
      action_details: {
        brand_or_product,
        reels_script: reelsScript,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in reelsScriptWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el guion de Reels: ${errorMessage}` }, { status: 200 });
  }
}