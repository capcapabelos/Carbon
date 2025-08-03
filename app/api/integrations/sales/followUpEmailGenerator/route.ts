// app/api/integrations/sales/followUpEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { previous_interaction_context, purpose_of_follow_up, call_to_action } = await req.json();

  if (!previous_interaction_context || !purpose_of_follow_up || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: previous_interaction_context, purpose_of_follow_up, call_to_action.' }, { status: 400 }); // Corrected: changed '=' to ':'
  }

  try {
    // Lógica real de la acción: Genera un correo de seguimiento.
    console.log(`FollowUpEmailGenerator: Generando correo de seguimiento sobre "${previous_interaction_context}".`);

    const emailContent = {
      subject: `Seguimiento de nuestra conversación sobre ${previous_interaction_context}`,
      body: `Hola [Nombre del Prospecto],\n\nEspero que estés bien. Quería hacer un seguimiento de nuestra última interacción sobre ${previous_interaction_context} con el propósito de ${purpose_of_follow_up}.\n\nPara facilitar el siguiente paso, ¿podrías por favor ${call_to_action}?`,
      closing: "Gracias y espero tu respuesta,\n[Tu Nombre]",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Correo de seguimiento generado con éxito para "${previous_interaction_context}".`,
      action_details: {
        previous_interaction_context,
        generated_email: emailContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in followUpEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el correo de seguimiento: ${errorMessage}` }, { status: 200 });
  }
}