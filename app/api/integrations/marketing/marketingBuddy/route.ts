// app/api/integrations/marketing/marketingBuddy/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { question, context } = await req.json();

  if (!question) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: question.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Procesa la pregunta de marketing y el contexto.
    // Aquí puedes integrar un modelo de lenguaje para generar una respuesta detallada
    // o consultar una base de conocimientos de marketing.
    console.log(`MarketingBuddy: Procesando pregunta para el usuario ${userId}: "${question}" con contexto: "${context}"`);

    const detailedAnswer = `Respuesta detallada sobre marketing a la pregunta: "${question}". Enfocándonos en el contexto: "${context}".`; // Placeholder

    return NextResponse.json({
      status: "success",
      message: `Aquí tienes una respuesta detallada a tu pregunta de marketing: "${question}"`,
      action_details: {
        question_asked: question,
        context_provided: context,
        detailed_answer: detailedAnswer,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in marketingBuddy:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al usar Marketing Buddy: ${errorMessage}` }, { status: 200 });
  }
}