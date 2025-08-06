// app/api/integrations/lifestyle/workoutPlanner/route.ts (versión final)
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  let requestBody;
  try {
    requestBody = await req.json();
  } catch (error) {
    return NextResponse.json({ status: "error", message: 'Invalid JSON in request body.' }, { status: 400 });
  }
  
  const { planType, topic, duration, specifics } = requestBody;

  const fitness_goal = topic;

  let days_per_week: number | undefined;
  let duration_minutes_per_session: number | undefined;

  // 👉 CAMBIO CLAVE: Valida que `duration` exista y no sea una cadena vacía antes de hacer el match
  if (duration && typeof duration === 'string' && duration.trim().length > 0) {
    const daysMatch = duration.match(/(\d+)\s*días/i);
    if (daysMatch && daysMatch[1]) {
      days_per_week = parseInt(daysMatch[1], 10);
    }
  
    const minutesMatch = duration.match(/(\d+)\s*minutos/i);
    if (minutesMatch && minutesMatch[1]) {
      duration_minutes_per_session = parseInt(minutesMatch[1], 10);
    }
  }

  // Valida que los parámetros esenciales para la lógica de la API estén presentes
  if (!fitness_goal || days_per_week === undefined || duration_minutes_per_session === undefined) {
    return NextResponse.json({
      status: "error",
      message: 'Missing required parameters or invalid format. Ensure "duration" includes both days (e.g., "4 días") and minutes (e.g., "60 minutos").'
    }, { status: 400 });
  }

  try {
    console.log(`WorkoutPlanner: Creando plan de entrenamiento para el usuario ${userId} con objetivo: ${fitness_goal}.`);

    const workoutPlan = {
      goal: fitness_goal,
      frequency: `${days_per_week} días a la semana`,
      session_duration: `${duration_minutes_per_session} minutos por sesión`,
      routine_details: specifics,
      notes: 'Calienta siempre antes y estira después. Adapta el plan a tu nivel y escucha a tu cuerpo.',
    };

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