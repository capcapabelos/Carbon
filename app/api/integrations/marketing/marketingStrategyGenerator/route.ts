import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // Ahora esperamos solo los parámetros de entrada
  const { 
    strategyType,
    business,
    objective,
    targetAudience
  } = await req.json();

  // Las validaciones se mantienen igual
  if (!business || !targetAudience || !objective) {
    return NextResponse.json({ 
      status: "error", 
      message: 'Missing required parameters: business, targetAudience, objective.' 
    }, { status: 400 });
  }

  try {
    // LÓGICA DE GENERACIÓN DE ESTRATEGIA CON IA
    // Aquí es donde harías la llamada a un modelo de lenguaje (como GPT-4)
    // para generar el texto de la estrategia en base a los inputs.
    console.log(`MarketingStrategyGenerator: Generando estrategia para "${business}" con objetivo "${objective}".`);

    const generatedStrategyContent = `
      ### Estrategia de Marketing para "${business}"

      **Tipo de Estrategia:** ${strategyType || 'General'}
      **Objetivo Principal:** ${objective}
      **Audiencia Objetivo:** ${targetAudience}

      ---
      
      #### 1. Resumen Ejecutivo
      Esta estrategia se centra en...

      #### 2. Tácticas
      - **Marketing de Contenidos:** Crear un blog con artículos sobre...
      - **Redes Sociales:** Lanzar campañas visuales en Instagram dirigidas a...
      - **Email Marketing:** Implementar una secuencia de bienvenida para nuevos suscriptores con...
      
      #### 3. Canales y KPIs
      - **Instagram:** Crecimiento del 15% en seguidores.
      - **Sitio Web:** Aumento del 10% en el tráfico orgánico.
    `; // Este es el texto que el LLM generaría.

    const marketingStrategy = {
      objective: objective,
      target_audience: targetAudience,
      generated_strategy: generatedStrategyContent, // ✅ El campo generado ahora se llena aquí
    };

    return NextResponse.json({
      status: "success",
      message: `Estrategia de marketing generada con éxito para "${business}".`,
      action_details: {
        business,
        objective,
        targetAudience,
        strategyType,
        generated_strategy: generatedStrategyContent, // ✅ Enviamos el contenido generado en el campo correcto
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in marketingStrategyGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la estrategia de marketing: ${errorMessage}` }, { status: 500 });
  }
}