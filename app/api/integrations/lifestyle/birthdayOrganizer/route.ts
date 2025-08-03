// app/api/integrations/lifestyle/birthdayOrganizer/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { person_name, preferences, budget, num_guests, event_type } = await req.json();

  if (!person_name || !preferences || preferences.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: person_name, preferences.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Organiza una celebración de cumpleaños.
    console.log(`BirthdayOrganizer: Organizando cumpleaños para ${person_name} con preferencias: ${preferences.join(', ')}.`);

    const birthdayPlan = {
      celebrant: person_name,
      type: event_type || 'Fiesta',
      guests: num_guests || 'sin especificar',
      budget: budget || 'medio',
      ideas: [
        `Temática basada en: ${preferences.join(' y ')}.`,
        `Actividades sugeridas: [Actividad 1], [Actividad 2].`,
        `Opciones de lugar: [Lugar A] o [Lugar B] si el presupuesto es ${budget || 'medio'}.`,
        `Comida y Bebida: Considerar [Tipo de Comida] para el grupo.`
      ],
      notes: 'Envía las invitaciones con tiempo. ¡Asegúrate de que sea una sorpresa si es lo que prefiere!',
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Plan de cumpleaños generado con éxito para ${person_name}.`,
      action_details: {
        celebrant: person_name,
        plan: birthdayPlan,
      }
    }, { status: 200 }); // Corrected: changed '=' to ':'

  } catch (error: any) {
    console.error('Error in birthdayOrganizer:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al organizar el cumpleaños: ${errorMessage}` }, { status: 200 });
  }
}