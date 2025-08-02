// app/api/integrations/sales/coldCalling/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_service, target_audience, main_benefit, call_to_action } = await req.json();

  if (!product_service || !target_audience || !main_benefit || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service, target_audience, main_benefit, call_to_action.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Escribe un guion para llamadas en frío.
    console.log(`ColdCalling: Generando guion de llamada en frío para "${product_service}" a "${target_audience}".`);

    const scriptContent = {
      opening: `Hola [Nombre del Prospecto], mi nombre es [Tu Nombre] de [Tu Empresa]. Espero no interrumpir.`,
      hook: `La razón de mi llamada es que ayudamos a ${target_audience} a lograr ${main_benefit}.`,
      qualification_questions: [
        `¿Cómo están manejando actualmente [Problema relacionado con main_benefit]?`,
        `¿Estarían abiertos a explorar una forma de lograr ${main_benefit} de manera más eficiente?`
      ],
      call_to_action: `Me gustaría agendar una breve llamada de 15 minutos para mostrarte cómo. ¿Te parece bien [Día y Hora Sugerida]?`,
      objection_handling_tips: "Prepárate para objeciones como 'no tengo tiempo' o 'no estoy interesado'.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Guion de llamada en frío generado con éxito para "${product_service}".`,
      action_details: {
        product_service,
        generated_script: scriptContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in coldCalling:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el guion de llamada en frío: ${errorMessage}` }, { status: 200 });
  }
}