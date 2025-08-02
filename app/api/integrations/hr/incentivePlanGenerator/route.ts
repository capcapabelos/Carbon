// app/api/integrations/hr/incentivePlanGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { team_role, main_goal, incentive_types, duration_months } = await req.json();

  if (!team_role || !main_goal || !incentive_types || incentive_types.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: team_role, main_goal, incentive_types.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un plan de incentivos eficaz.
    // Esto implicaría diseñar un esquema de incentivos que alinee los objetivos
    // del equipo con las recompensas, considerando el tipo y duración.
    console.log(`IncentivePlanGenerator: Generando plan de incentivos para el equipo de "${team_role}" con objetivo: "${main_goal}" para el usuario ${userId}.`);

    const incentivePlan = {
      team_role: team_role,
      goal: main_goal,
      incentive_structure: incentive_types.map((type: string) => {
        if (type === 'financieros') return `Incentivos financieros: Bonos por rendimiento o comisiones.`;
        if (type === 'reconocimiento') return `Reconocimiento: Premios al empleado del mes, menciones públicas.`;
        if (type === 'desarrollo_profesional') return `Desarrollo profesional: Acceso a cursos o conferencias.`;
        return `Tipo de incentivo: ${type}.`;
      }),
      duration: `${duration_months || 6} meses`,
      metrics_to_track: `Métricas clave: [Métrica 1], [Métrica 2] para evaluar el progreso hacia "${main_goal}".`,
      notes: "Comunicar claramente el plan al equipo es crucial para su éxito.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Plan de incentivos para el equipo de "${team_role}" generado con éxito.`,
      action_details: {
        team_role,
        incentive_plan: incentivePlan,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in incentivePlanGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al crear el plan de incentivos: ${errorMessage}` }, { status: 200 });
  }
}