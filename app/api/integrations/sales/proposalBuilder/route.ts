// app/api/integrations/sales/proposalBuilder/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { client_name, your_service_offer, client_problem, expected_results, budget_estimate } = await req.json();

  if (!client_name || !your_service_offer || !client_problem || !expected_results) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: client_name, your_service_offer, client_problem, expected_results.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera una propuesta de negocio completa.
    // Esto implicaría el uso de un LLM para redactar las secciones de la propuesta
    // basándose en los problemas del cliente y los resultados esperados.
    console.log(`ProposalBuilder: Generando propuesta para ${client_name} sobre "${your_service_offer}".`);

    const proposalContent = {
      title: `Propuesta de Servicios para ${client_name}: ${your_service_offer}`,
      introduction: `Estimado/a ${client_name}, presentamos esta propuesta para abordar el problema de "${client_problem}" con nuestra solución.`,
      problem_statement: `Entendemos que su organización enfrenta el desafío de "${client_problem}".`,
      solution_overview: `Nuestra oferta de "${your_service_offer}" está diseñada para resolver este problema mediante [métodos/características clave].`,
      expected_outcomes: `Al implementar nuestra solución, usted puede esperar: ${expected_results.join(', ')}.`,
      investment: `La inversión estimada para este proyecto es ${budget_estimate || 'a discutir'}.`,
      call_to_action: "Esperamos su pronta respuesta para discutir los próximos pasos.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Propuesta de negocio generada con éxito para ${client_name}.`,
      action_details: {
        client_name,
        generated_proposal: proposalContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in proposalBuilder:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la propuesta: ${errorMessage}` }, { status: 200 });
  }
}