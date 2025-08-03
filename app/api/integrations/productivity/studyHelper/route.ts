// app/api/integrations/productivity/studyHelper/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { topic, study_goal, input_text, output_format } = await req.json();

  if (!topic || !study_goal) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, study_goal.' }, { status: 400 });
  }

  try {
    // Real business logic: Provide study assistance (notes, summaries).
    // This would involve using an LLM to process input text or generate
    // relevant content based on the topic and study goal.
    console.log(`StudyHelper: Providing study assistance for topic "${topic}" with goal "${study_goal}".`);

    let generatedStudyMaterial = '';
    const textSnippet = input_text ? input_text.substring(0, 150) + (input_text.length > 150 ? '...' : '') : 'no specific text provided';

    switch (output_format) {
      case 'notas':
        generatedStudyMaterial = `**Notas Clave sobre ${topic}:**\n- [Concepto Principal de: "${textSnippet}"]\n- [Detalle Importante]`;
        break;
      case 'preguntas_clave':
        generatedStudyMaterial = `**Preguntas Clave sobre ${topic}:**\n1. ¿Cuál es la definición de [término clave]?\n2. ¿Cómo se aplica [concepto] en el contexto de "${textSnippet}"?`;
        break;
      case 'mapa_mental_ideas':
        generatedStudyMaterial = `**Ideas para Mapa Mental sobre ${topic}:**\n- Centro: ${topic}\n   - Ramas: [Idea A], [Idea B], [Idea C]`;
        break;
      case 'resumen':
      default:
        generatedStudyMaterial = `**Resumen sobre ${topic} para ${study_goal}:**\nEste material sintetiza "${textSnippet}" para ayudarte a ${study_goal}. Aborda los fundamentos de ${topic} y sus implicaciones.`;
        break;
    }

    return NextResponse.json({
      status: "success",
      message: `Study material generated successfully for "${topic}".`,
      action_details: {
        topic,
        study_goal,
        generated_material: generatedStudyMaterial,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in studyHelper:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error providing study assistance: ${errorMessage}` }, { status: 200 });
  }
}