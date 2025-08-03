// app/api/integrations/sales/emailListBuilder/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { target_niche_or_demographic, data_sources_to_consider, output_format } = await req.json();

  if (!target_niche_or_demographic) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: target_niche_or_demographic.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Construye una lista de correos objetivo.
    // Esto implicaría sugerir fuentes de datos, estrategias de segmentación,
    // y posiblemente integraciones con herramientas de búsqueda de leads.
    console.log(`EmailListBuilder: Construyendo lista de correos para "${target_niche_or_demographic}".`);

    const listBuilderResult: {
      target_audience: string;
      format: string;
      suggestions: string[]; // Explicitly define suggestions as a string array
    } = {
      target_audience: target_niche_or_demographic,
      format: output_format || 'ideas_de_segmentacion',
      suggestions: [],
    }; // Placeholder de generación

    if (output_format === 'ideas_de_segmentacion' || !output_format) {
      listBuilderResult.suggestions = [
        `Perfiles ideales: [Edad], [Intereses], [Sector].`,
        `Criterios de segmentación: [Puesto], [Empresa], [Ubicación].`,
      ];
    } else if (output_format === 'estrategias_de_captacion') {
      listBuilderResult.suggestions = [
        `Estrategia 1: Ofrecer un eBook gratuito a cambio del correo.`,
        `Estrategia 2: Webinar exclusivo para ${target_niche_or_demographic}.`,
      ];
    }

    if (data_sources_to_consider && data_sources_to_consider.length > 0) {
      listBuilderResult.suggestions.push(`Considerar fuentes como: ${data_sources_to_consider.join(', ')}.`);
    }

    return NextResponse.json({
      status: "success",
      message: `Ideas para construir tu lista de correos para "${target_niche_or_demographic}" generadas con éxito.`,
      action_details: {
        target_niche_or_demographic,
        generated_ideas: listBuilderResult,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in emailListBuilder:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al construir la lista de correos: ${errorMessage}` }, { status: 200 });
  }
}