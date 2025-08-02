// app/api/integrations/social/facebookAdsWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_service_name, target_audience, key_benefit, call_to_action, ad_objective } = await req.json();

  if (!product_service_name || !target_audience || !key_benefit || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service_name, target_audience, key_benefit, call_to_action.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Redacta un anuncio de Facebook.
    console.log(`FacebookAdsWriter: Redactando anuncio para "${product_service_name}" con objetivo "${ad_objective || 'ventas'}".`);

    const adContent = {
      headline: `¡${key_benefit}! Descubre ${product_service_name} Hoy.`,
      body: `¿Eres parte de ${target_audience}? ${product_service_name} te ofrece el principal beneficio de ${key_benefit}. ¡No te lo pierdas!`,
      call_to_action_button: call_to_action,
      suggested_image_text: `Imagen de alta calidad de ${product_service_name}.`,
      // Se podrían añadir sugerencias de targeting, duración de la campaña, etc.
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Anuncio de Facebook redactado con éxito para "${product_service_name}".`,
      action_details: {
        product_service_name,
        ad_content: adContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in facebookAdsWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al redactar el anuncio de Facebook: ${errorMessage}` }, { status: 200 });
  }
}