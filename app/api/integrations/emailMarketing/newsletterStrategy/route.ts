// En app/api/integrations/emailMarketing/newsletterStrategy/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { industry_or_niche, target_audience, frequency, num_months } = await req.json();

  // Log de depuración: Muestra los parámetros recibidos antes de la validación.
  console.log('DEBUG: Parámetros recibidos en newsletterStrategy API:', { industry_or_niche, target_audience, frequency, num_months });

  // La validación es correcta, pero el problema es que `industry_or_niche` o `target_audience`
  // están llegando como `null`, `undefined` o una cadena vacía.
  if (!industry_or_niche || !target_audience || industry_or_niche.trim() === '' || target_audience.trim() === '') {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: industry_or_niche, target_audience.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un calendario mensual de boletines con temas e ideas de publicación.
    console.log(`NewsletterStrategy: Generando estrategia de newsletter para el usuario ${userId} para la industria "${industry_or_niche}".`);

    const strategyDetails: {
      industry: string;
      audience: string;
      frequency: string;
      calendar_period_months: number;
      content_ideas: { month: string; themes: string[]; call_to_actions: string[]; }[]; // Explicitly define the type
    } = {
      industry: industry_or_niche,
      audience: target_audience,
      frequency: frequency || 'mensual',
      calendar_period_months: num_months || 1,
      content_ideas: [],
    };

    // Placeholder para la generación de ideas de contenido por mes
    for (let i = 0; i < (num_months || 1); i++) {
      strategyDetails.content_ideas.push({
        month: `Mes ${i + 1}`,
        themes: [`Tema principal sobre ${industry_or_niche}`, 'Novedades del sector', 'Consejos para el cliente'],
        call_to_actions: ['Visitar blog', 'Descargar guía', 'Oferta exclusiva'],
      });
    }

    return NextResponse.json({
      status: "success",
      message: `Estrategia de newsletter generada con éxito para la industria de "${industry_or_niche}".`,
      action_details: {
        strategy: strategyDetails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in newsletterStrategy:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la estrategia de newsletter: ${errorMessage}` }, { status: 200 });
  }
}