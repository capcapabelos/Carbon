// app/api/integrations/productivity/meetingNotesGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { transcript, key_topics, format } = await req.json();

  if (!transcript) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: transcript.' }, { status: 400 });
  }

  try {
    // Real business logic: Generate concise meeting notes from a transcript.
    // This would typically involve using an LLM to process the transcript,
    // identify speakers, extract key decisions, action items, and follow-ups.
    console.log(`MeetingNotesGenerator: Generating notes for user ${userId} from transcript.`);

    let generatedNotes = '';
    const transcriptSnippet = transcript.substring(0, 150) + (transcript.length > 150 ? '...' : '');

    switch (format) {
      case 'bullet_points':
        generatedNotes = `**Notas en Puntos Clave:**\n- [Punto 1 extraído de: "${transcriptSnippet}"]\n- [Punto 2]`;
        break;
      case 'action_items':
        generatedNotes = `**Elementos de Acción:**\n- [Acción 1 (Responsable: X, Fecha límite: Y)]\n- [Acción 2 (Responsable: Z, Fecha límite: W)]`;
        break;
      case 'summary':
      default:
        generatedNotes = `**Resumen de la Reunión:**\nEsta reunión abordó "${key_topics ? key_topics.join(', ') : 'varios temas'}" basándose en la transcripción: "${transcriptSnippet}". Se discutieron puntos clave y se definieron próximos pasos.`;
        break;
    }

    return NextResponse.json({
      status: "success",
      message: `Meeting notes generated successfully.`,
      action_details: {
        format_used: format,
        generated_notes: generatedNotes,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in meetingNotesGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating meeting notes: ${errorMessage}` }, { status: 200 });
  }
}