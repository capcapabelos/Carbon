// app/api/integrations/social/tikTokWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_brand, video_goal, key_message, trend_context } = await req.json();

  if (!product_brand || !video_goal) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_brand, video_goal.' }, { status: 400 }); // Corrected: changed '=' to ':'
  }

  try {
    // Lógica real de la acción: Genera ideas o guiones para un video de TikTok.
    console.log(`TikTokWriter: Generando guion de TikTok para "${product_brand}" con objetivo "${video_goal}".`);

    const tikTokScript = {
      hook: `(Sonido de tendencia ${trend_context || 'viral'}) ¡No vas a creer cómo ${product_brand} puede hacer esto!`,
      body: `Muestra ${product_brand} en acción, destacando ${key_message || 'sus características clave'}. Rápido y visual.`,
      call_to_action: `¡Haz clic en el enlace de la bio para más!`,
      hashtags: [`#${product_brand.replace(/\s/g, '')}`, `#${video_goal}`, `#TikTokViral`],
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Guion de TikTok generado con éxito para "${product_brand}".`,
      action_details: {
        product_brand,
        tiktok_script: tikTokScript,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in tikTokWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el guion de TikTok: ${errorMessage}` }, { status: 200 });
  }
}