// app/api/integrations/content/faqGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_or_brand_name, common_questions, source_material, num_questions } = await req.json();

  if (!product_or_brand_name) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: product_or_brand_name.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea una sección de preguntas frecuentes (FAQ).
    // Esto implicaría usar un LLM para generar preguntas y respuestas basándose en
    // el nombre del producto/marca, preguntas comunes y material fuente.
    console.log(`FAQGenerator: Creando FAQs para "${product_or_brand_name}" para el usuario ${userId}.`);

    const generatedFAQs = [];
    const questionsToGenerate = num_questions || 5;
    const materialSnippet = source_material ? source_material.substring(0, 100) + '...' : 'sin material de origen específico';

    // Placeholder para la generación de FAQs
    for (let i = 0; i < questionsToGenerate; i++) {
      let question = common_questions && common_questions[i] ? common_questions[i] : `Pregunta Frecuente ${i + 1} sobre ${product_or_brand_name}`;
      let answer = `Respuesta detallada a "${question}", basada en "${materialSnippet}".`;
      generatedFAQs.push({ question, answer });
    }

    return NextResponse.json({
      status: "success",
      message: `Preguntas frecuentes (FAQ) generadas con éxito para "${product_or_brand_name}".`,
      action_details: {
        product_or_brand_name,
        generated_faqs: generatedFAQs,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in faqGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar las FAQs: ${errorMessage}` }, { status: 200 });
  }
}