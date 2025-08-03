// app/api/integrations/business/negotiationAdvisor/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { negotiation_scenario, your_goals, other_party_goals, leverage_points } = await req.json();

  if (!negotiation_scenario || !your_goals || your_goals.length === 0 || !other_party_goals || other_party_goals.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: negotiation_scenario, your_goals, other_party_goals.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Ofrece orientación para negociar.
    // Esto implicaría analizar los objetivos de ambas partes, el escenario, y los puntos de influencia
    // para sugerir estrategias y tácticas de negociación.
    console.log(`NegotiationAdvisor: Ofreciendo consejos para el escenario de negociación: "${negotiation_scenario}" para el usuario ${userId}.`);

    const negotiationAdvice: {
      scenario: string;
      your_objectives: string[];
      their_objectives: string[];
      strategies: string[]; // Explicitly define strategies as an array of strings
    } = {
      scenario: negotiation_scenario,
      your_objectives: your_goals,
      their_objectives: other_party_goals,
      strategies: [],
    };

    negotiationAdvice.strategies.push(
      `**Entendimiento Mutuo:** Comienza reconociendo los objetivos de la otra parte (${other_party_goals.join(', ')}).`,
      `**Puntos Fuertes:** Destaca tus puntos de influencia: ${leverage_points && leverage_points.length > 0 ? leverage_points.join(', ') : 'Ninguno especificado, busca el valor mutuo.'}.`,
      `**Alternativas:** Ten claras tus alternativas si el acuerdo no se logra.`,
      `**Propuesta:** Formula tu propuesta buscando lograr: ${your_goals.join(', ')}.`
    );

    return NextResponse.json({
      status: "success",
      message: `Consejos de negociación generados con éxito para el escenario: "${negotiation_scenario}".`,
      action_details: {
        negotiation_scenario,
        negotiation_advice: negotiationAdvice,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in negotiationAdvisor:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al obtener consejos de negociación: ${errorMessage}` }, { status: 200 });
  }
}