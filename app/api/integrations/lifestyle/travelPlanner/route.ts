// app/api/integrations/lifestyle/travelPlanner/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { destination, start_date, end_date, interests, budget_level } = await req.json();

  if (!destination || !start_date || !end_date) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: destination, start_date, end_date.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Planifica un viaje.
    // Esto podría implicar buscar vuelos, hoteles, actividades, etc.
    console.log(`TravelPlanner: Planificando viaje a ${destination} del ${start_date} al ${end_date}.`);

    const travelPlan = {
      destination: destination,
      dates: `${start_date} - ${end_date}`,
      activities: interests ? `Basado en tus intereses (${interests.join(', ')}), te sugerimos visitar [Atracción 1], [Atracción 2], y disfrutar de [Actividad 1].` : 'Te sugerimos visitar atracciones populares y disfrutar de la gastronomía local.',
      accommodation: `Recomendaciones de hoteles en ${budget_level || 'rango medio'}.`,
      transportation: 'Opciones de vuelo y transporte local.',
    }; // Placeholder

    return NextResponse.json({
      status: "success",
      message: `Plan de viaje generado con éxito para ${destination}.`,
      action_details: {
        destination,
        travel_plan: travelPlan,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in travelPlanner:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al planificar el viaje: ${errorMessage}` }, { status: 200 });
  }
}