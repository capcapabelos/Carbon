// app/api/integrations/content/blogPostWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { topic, target_audience, length, call_to_action } = await req.json();

  if (!topic || !target_audience) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, target_audience.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera un artículo de blog convincente.
    // Esto implicaría usar un LLM para escribir el contenido, la estructura y las llamadas a la acción.
    console.log(`BlogPostWriter: Generando artículo de blog sobre "${topic}" para la audiencia "${target_audience}" para el usuario ${userId}.`);

    const blogPost = {
      title: `El Impacto de ${topic} en ${target_audience}`,
      introduction: `Explora cómo ${topic} está moldeando el mundo de ${target_audience}.`,
      main_sections: [
        `Sección 1: ¿Qué es ${topic}?`,
        `Sección 2: Beneficios para ${target_audience}.`,
        `Sección 3: Pasos para aplicar ${topic}.`,
      ],
      conclusion: `Esperamos que este artículo te inspire a profundizar en ${topic}.`,
      call_to_action_text: call_to_action || 'Comenta tus ideas.',
      length_estimate: length || 'medio',
    }; // Placeholder para la generación de contenido

    return NextResponse.json({
      status: "success",
      message: `Artículo de blog sobre "${topic}" generado con éxito.`,
      action_details: {
        topic,
        generated_blog_post: blogPost,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in blogPostWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el artículo de blog: ${errorMessage}` }, { status: 200 });
  }
}