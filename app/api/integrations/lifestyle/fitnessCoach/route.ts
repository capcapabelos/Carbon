// app/api/integrations/lifestyle/fitnessCoach/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { fitness_goal, current_fitness_level, preferred_exercise_type, available_time_per_week } = await req.json();

  if (!fitness_goal || !current_fitness_level) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: fitness_goal, current_fitness_level.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera un plan de entrenamiento.
    console.log(`FitnessCoach: Generando plan para objetivo "${fitness_goal}" y nivel "${current_fitness_level}".`);

    const workoutPlan = {
      goal: fitness_goal,
      level: current_fitness_level,
      duration_per_session: available_time_per_week ? `${Math.round(available_time_per_week / 3)} minutos por sesión (3 sesiones/semana)` : '30-45 minutos por sesión',
      exercise_type: preferred_exercise_type || 'Variado (cardio, fuerza, flexibilidad)',
      sample_workout: [
        "Calentamiento (5 min)",
        "Ejercicio A (3 series de 10-12 repeticiones)",
        "Ejercicio B (3 series de 10-12 repeticiones)",
        "Estiramientos (5 min)",
      ],
      notes: "Consulta a un profesional antes de iniciar cualquier rutina de ejercicios.",
    }; // Placeholder

    return NextResponse.json({
      status: "success",
      message: `Plan de entrenamiento generado con éxito para tu objetivo de "${fitness_goal}".`,
      action_details: {
        fitness_goal,
        generated_plan: workoutPlan,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in fitnessCoach:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el plan de entrenamiento: ${errorMessage}` }, { status: 200 });
  }
  }