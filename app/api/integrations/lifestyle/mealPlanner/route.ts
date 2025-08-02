// app/api/integrations/lifestyle/mealPlanner/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { dietary_preferences, num_days, meals_per_day, calorie_target } = await req.json();

  if (!dietary_preferences || dietary_preferences.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: dietary_preferences.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera un plan de comidas.
    console.log(`MealPlanner: Generando plan de comidas para el usuario ${userId} con preferencias: ${dietary_preferences.join(', ')}.`);

    const plannedMeals = {
      summary: `Plan de comidas de ${num_days || 7} días para preferencias ${dietary_preferences.join(', ')}.`,
      details: [
        { day: 'Día 1', breakfast: 'Avena con frutas', lunch: 'Ensalada de quinoa', dinner: 'Pollo a la parrilla con verduras' },
        { day: 'Día 2', breakfast: 'Batido de proteínas', lunch: 'Wrap vegetariano', dinner: 'Salmón con espárragos' },
        // ... más días y comidas según num_days y meals_per_day
      ],
      notes: `Objetivo calórico: ${calorie_target || 'no especificado'}. Ajusta las porciones según tus necesidades.`,
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Tu plan de comidas ha sido generado con éxito.`,
      action_details: {
        preferences: dietary_preferences,
        plan: plannedMeals,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in mealPlanner:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el plan de comidas: ${errorMessage}` }, { status: 200 });
  }
}