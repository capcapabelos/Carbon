// app/api/integrations/hr/employeeOnboard/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { employee_name, role, first_day_tasks, first_week_goals, mentor_name } = await req.json();

  if (!employee_name || !role || !first_day_tasks || first_day_tasks.length === 0 || !first_week_goals || first_week_goals.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: employee_name, role, first_day_tasks, first_week_goals.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un plan de integración (onboarding) personalizado.
    // Esto implicaría generar un plan estructurado, quizás con fechas y responsables.
    console.log(`EmployeeOnboard: Creando plan de onboarding para ${employee_name} (${role}) para el usuario ${userId}.`);

    const onboardingPlan = {
      employee: employee_name,
      position: role,
      first_day: first_day_tasks,
      first_week: first_week_goals,
      mentor: mentor_name || 'No asignado',
      full_plan_outline: [
        "Día 1: Bienvenida, configuración de equipos, introducción al equipo.",
        "Semana 1: Formación inicial, primeras tareas, reuniones clave.",
        "Primer Mes: Integración en proyectos, formación avanzada, feedback.",
      ],
      notes: "Asegúrate de que el mentor esté disponible y que el empleado tenga todos los recursos necesarios.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Plan de onboarding para "${employee_name}" (${role}) generado con éxito.`,
      action_details: {
        employee_name,
        onboarding_plan: onboardingPlan,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in employeeOnboard:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al crear el plan de onboarding: ${errorMessage}` }, { status: 200 });
  }
}