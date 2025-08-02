// app/api/integrations/sales/vslWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_service_name, target_audience_problem, solution_benefits, call_to_action, urgency_scarcity } = await req.json();

  if (!product_service_name || !target_audience_problem || !solution_benefits || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service_name, target_audience_problem, solution_benefits, call_to_action.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Redacta una carta de ventas en video (VSL) persuasiva.
    console.log(`VSLWriter: Redactando VSL para "${product_service_name}" resolviendo el problema: "${target_audience_problem}".`);

    const vslScript = {
      headline_hook: `¿Te identificas con el problema de ${target_audience_problem}?`,
      problem_agitation: `Sabemos lo frustrante que es ${target_audience_problem} y cómo afecta a tu [aspecto de la vida/negocio].`,
      solution_introduction: `Pero hay una solución. Presentamos "${product_service_name}".`,
      benefits_showcase: solution_benefits.map((benefit: string) => `Con ${product_service_name}, podrás ${benefit}.`),
      call_to_action_segment: `Es hora de actuar. ${call_to_action}.`,
      urgency_scarcity_line: urgency_scarcity ? "¡Esta oferta es por tiempo limitado!" : "",
      closing: "Haz clic en el enlace de abajo para transformar tu [situación].",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Guion de VSL generado con éxito para "${product_service_name}".`,
      action_details: {
        product_service_name,
        generated_vsl_script: vslScript,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in vslWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al redactar el VSL: ${errorMessage}` }, { status: 200 });
  }
}