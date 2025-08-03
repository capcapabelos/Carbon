// app/api/integrations/business/competitorAnalyzer/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { your_company_name, competitor_names, analysis_scope } = await req.json();

  if (!your_company_name || !competitor_names || competitor_names.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: your_company_name, competitor_names.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Analiza a tus competidores.
    // Esto implicaría investigar a los competidores en línea, sus ofertas, precios,
    // presencia en marketing, y destacar fortalezas/debilidades en el ámbito de análisis.
    console.log(`CompetitorAnalyzer: Analizando competidores para "${your_company_name}" con foco en "${analysis_scope || 'general'}" para el usuario ${userId}.`);

    const analysisResult: {
      your_company: string;
      competitors_analyzed: string[];
      analysis_focus: string;
      insights: string[]; // Explicitly define insights as an array of strings
    } = {
      your_company: your_company_name,
      competitors_analyzed: competitor_names,
      analysis_focus: analysis_scope || 'general',
      insights: [],
    };

    if (analysis_scope === 'marketing' || !analysis_scope) {
      analysisResult.insights.push(
        `**${competitor_names[0]}**: Estrategias de marketing digital agresivas en [Plataforma].`,
        `**${your_company_name}**: Oportunidad de diferenciar el mensaje en [Canal].`
      );
    }
    if (analysis_scope === 'productos') {
      analysisResult.insights.push(
        `**${competitor_names[0]}**: Gama de productos más amplia, pero con menos especialización.`,
        `**${your_company_name}**: Fortalecer la oferta de [Producto Clave] donde somos líderes.`
      );
    }
    // Añadir más lógica para 'precios', 'servicio_cliente', 'general'

    return NextResponse.json({
      status: "success",
      message: `Análisis de competidores completado para "${your_company_name}".`,
      action_details: {
        your_company_name,
        analysis_results: analysisResult,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in competitorAnalyzer:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al analizar competidores: ${errorMessage}` }, { status: 200 });
  }
}