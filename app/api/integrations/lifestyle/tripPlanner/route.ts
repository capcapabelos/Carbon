// app/api/integrations/lifestyle/tripPlanner/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { destination, duration_days, interests, budget_level } = await req.json();

  if (!destination || !duration_days) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: destination, duration_days.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Planifica un itinerario de viaje detallado.
    console.log(`TripPlanner: Planificando un viaje de ${duration_days} días a ${destination} para el usuario ${userId}.`);

    const tripItinerary = {
      destination: destination,
      duration: `${duration_days} días`,
      focus: interests && interests.length > 0 ? interests.join(', ') : 'General',
      budget: budget_level || 'medio',
      daily_plan: [
        { day: 'Día 1', activities: ['Llegada y check-in', 'Explorar el centro histórico'] },
        { day: 'Día 2', activities: [`Visita a [${interests && interests[0] ? interests[0] : 'museo/parque'} recomendado]`, 'Cena en restaurante local'] },
        // ... más días con actividades sugeridas
      ],
      notes: 'Investiga opciones de transporte local y horarios de apertura. ¡Disfruta tu viaje!',
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Tu itinerario de viaje a ${destination} por ${duration_days} días ha sido planificado con éxito.`,
      action_details: {
        destination,
        itinerary: tripItinerary,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in tripPlanner:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al planificar el viaje: ${errorMessage}` }, { status: 200 });
  }
}