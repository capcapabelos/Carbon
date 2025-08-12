import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { platforms, content_pillars, frequency_per_platform, target_audience } = await req.json();

  if (!platforms || platforms.length === 0 || !content_pillars || content_pillars.length === 0 || !frequency_per_platform) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: platforms, content_pillars, frequency_per_platform.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un calendario de contenido para redes sociales.
    const strategy = {
      platforms: platforms.join(', '), // Unimos las plataformas en un string
      content_pillars: content_pillars.join(', '), // Unimos los pilares en un string
      publishing_frequency: frequency_per_platform,
      target_audience_description: target_audience || 'clientes potenciales',
      sample_content_calendar: [
        { week: 1, theme: content_pillars[0], posts: `[${platforms[0]}: Post educativo], [${platforms[1]}: Reel de entretenimiento]` },
        { week: 2, theme: content_pillars[1], posts: `[${platforms[0]}: Pregunta a la comunidad], [${platforms[1]}: Testimonio de cliente]` },
        // ... más semanas
      ],
      tips: 'Ajusta según el rendimiento. Analiza métricas regularmente.',
    };

    // Construir la cadena de texto de la estrategia completa
    let generatedStrategyText = `**Resumen de la Estrategia:**\n- Plataformas: ${strategy.platforms}\n- Pilares de Contenido: ${strategy.content_pillars}\n- Frecuencia: ${strategy.publishing_frequency}\n- Audiencia: ${strategy.target_audience_description}\n\n**Calendario de Contenido de Ejemplo:**\n`;
    strategy.sample_content_calendar.forEach(item => {
      generatedStrategyText += `- Semana ${item.week}: Tema '${item.theme}'. Publicaciones: ${item.posts}\n`;
    });
    generatedStrategyText += `\nConsejos: ${strategy.tips}`;

    // ✅ CORRECCIÓN CLAVE: Devolver los datos con el formato que el modal espera.
    return NextResponse.json({
      status: "success",
      message: `Estrategia de redes sociales y calendario de contenido generados con éxito.`,
      action_details: {
        strategyType: `Estrategia de Redes Sociales`, // Valor fijo o basado en el prompt
        business: 'Mi marca de ropa deportiva, "Athlefit"', // Ejemplo, podría ser extraído del prompt
        objective: 'Aumentar el engagement', // Ejemplo, podría ser extraído del prompt
        targetAudience: target_audience, // Se rellena si está presente
        generatedStrategy: generatedStrategyText, // Este es el campo clave con la estrategia completa
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in socialMediaStrategy:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la estrategia de redes sociales: ${errorMessage}` }, { status: 200 });
  }
}