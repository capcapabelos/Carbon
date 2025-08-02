// app/api/integrations/sales/discoveryCallScriptWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { your_solution, target_customer_pain_points, desired_outcome_of_call } = await req.json();

  if (!your_solution || !target_customer_pain_points || !desired_outcome_of_call) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: your_solution, target_customer_pain_points, desired_outcome_of_call.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera un guion para llamadas exploratorias.
    console.log(`DiscoveryCallScriptWriter: Generando guion para llamadas de descubrimiento para "${your_solution}".`);

    const scriptContent = {
      opening: `Hola [Nombre del Prospecto], gracias por tomarte el tiempo. Mi objetivo hoy es entender mejor tus desafíos relacionados con [Industria/Área de Problema].`,
      pain_point_questions: target_customer_pain_points.map((pain: string) => `Cuéntame más sobre cómo "${pain}" te afecta.`),
      solution_bridge: `Entiendo. Precisamente, nuestra solución "${your_solution}" ha ayudado a otras empresas a resolver [problema similar].`,
      qualification_questions: [
        "¿Cuáles son tus prioridades actuales en esta área?",
        "¿Hay un presupuesto asignado para resolver este tipo de desafíos?",
      ],
      next_steps: `Basado en lo que hemos hablado, el siguiente paso sería ${desired_outcome_of_call}. ¿Te parece bien?`,
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Guion para llamadas exploratorias generado con éxito para "${your_solution}".`,
      action_details: {
        your_solution,
        generated_script: scriptContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in discoveryCallScriptWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el guion de llamada exploratoria: ${errorMessage}` }, { status: 200 });
  }
}