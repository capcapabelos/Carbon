// app/api/integrations/lifestyle/mindfulnessGuide/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { mood, time_available, specific_focus } = await req.json();

  if (!mood && !specific_focus) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: mood or specific_focus.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Sugiere una práctica de mindfulness.
    console.log(`MindfulnessGuide: Sugiriendo práctica para estado de ánimo "${mood || 'general'}" con foco en "${specific_focus || 'bienestar'}"`);

    const mindfulnessPractice = {
      type: specific_focus === 'ansiedad' ? 'Meditación Guiada para la Calma' : 'Ejercicio de Respiración Consciente',
      duration: time_available || '10 minutos',
      instructions: "Encuentra un lugar tranquilo. Siéntate cómodamente. Cierra los ojos y concéntrate en tu respiración. Observa las sensaciones sin juzgar.",
      benefits: `Ayuda a reducir el estrés y mejora la concentración, especialmente para ${mood || 'cualquier estado de ánimo'}.`,
    }; // Placeholder

    return NextResponse.json({
      status: "success",
      message: `Aquí tienes una práctica de mindfulness recomendada.`,
      action_details: {
        mood,
        practice_suggested: mindfulnessPractice,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in mindfulnessGuide:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al sugerir la práctica de mindfulness: ${errorMessage}` }, { status: 200 });
  }
}