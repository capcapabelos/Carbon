// app/api/integrations/recruitment/interviewPlanner/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { job_title, candidate_experience_level, interview_focus_areas, interview_type } = await req.json();

  if (!job_title || !candidate_experience_level || !interview_focus_areas || interview_focus_areas.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: job_title, candidate_experience_level, interview_focus_areas.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Planifica una entrevista eficiente para un candidato.
    // Esto implicaría generar preguntas, escenarios o criterios de evaluación.
    console.log(`InterviewPlanner: Planificando entrevista para "${job_title}" (nivel ${candidate_experience_level}).`);

    const interviewPlan = {
      job_title: job_title,
      candidate_level: candidate_experience_level,
      interview_type: interview_type || 'inicial',
      focus_areas: interview_focus_areas,
      suggested_questions: interview_focus_areas.map((area: string) => `Pregunta sobre ${area} para un nivel ${candidate_experience_level}.`),
      evaluation_criteria: `Criterios de evaluación para ${job_title} basados en ${interview_focus_areas.join(', ')}.`,
      notes: "Asegúrate de un ambiente cómodo para el candidato. Toma notas claras y objetivas.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Plan de entrevista generado con éxito para el puesto de "${job_title}".`,
      action_details: {
        job_title,
        interview_plan: interviewPlan,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in interviewPlanner:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al planificar la entrevista: ${errorMessage}` }, { status: 200 });
  }
}