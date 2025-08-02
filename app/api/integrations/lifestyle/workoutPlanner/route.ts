// app/api/integrations/lifestyle/workoutPlanner/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { fitness_goal, days_per_week, duration_minutes_per_session, equipment_available } = await req.json();

  if (!fitness_goal || !days_per_week || !duration_minutes_per_session) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: fitness_goal, days_per_week, duration_minutes_per_session.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un plan de entrenamiento.
    console.log(`WorkoutPlanner: Creando plan de entrenamiento para el usuario ${userId} con objetivo: ${fitness_goal}.`);

    const workoutPlan = {
      goal: fitness_goal,
      frequency: `${days_per_week} días a la semana`,
      session_duration: `${duration_minutes_per_session} minutos por sesión`,
      equipment: equipment_available && equipment_available.length > 0 ? equipment_available.join(', ') : 'No especificado (entrenamiento con peso corporal o básico)',
      sample_routine: [
        { day: 'Día 1', focus: 'Fuerza tren superior', exercises: ['Flexiones', 'Remo con mancuernas'] },
        { day: 'Día 2', focus: 'Fuerza tren inferior', exercises: ['Sentadillas', 'Zancadas'] },
        { day: 'Día 3', focus: 'Cardio y Core', exercises: ['Burpees', 'Plancha'] },
        // ... más días según days_per_week
      ],
      notes: 'Calienta siempre antes y estira después. Adapta el plan a tu nivel y escucha a tu cuerpo.',
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Tu plan de entrenamiento para el objetivo "${fitness_goal}" ha sido creado con éxito.`,
      action_details: {
        goal: fitness_goal,
        plan: workoutPlan,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in workoutPlanner:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al crear el plan de entrenamiento: ${errorMessage}` }, { status: 200 });
  }
}