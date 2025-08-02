// app/api/integrations/recruitment/emailOutreachSender/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { recipient_type, purpose_of_outreach, personalization_details, call_to_action } = await req.json();

  if (!recipient_type || !purpose_of_outreach || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: recipient_type, purpose_of_outreach, call_to_action.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un correo de contacto atractivo.
    // Esto implicaría generar el contenido del email y, opcionalmente,
    // integrarlo con un sistema de envío de emails.
    console.log(`EmailOutreachSender: Creando correo de contacto para "${recipient_type}" con el propósito de "${purpose_of_outreach}".`);

    const emailContent = {
      subject: `Oportunidad para ${recipient_type}: ${purpose_of_outreach}`,
      body: `Estimado/a [Nombre del ${recipient_type}],\n\nMe pongo en contacto contigo con el propósito de "${purpose_of_outreach}".\n\n${personalization_details ? `En particular, me llamó la atención ${personalization_details}. ` : ''}Creemos que podríamos [beneficio de la interacción].\n\nPara explorar más, ¿podrías por favor ${call_to_action}?`,
      closing: "Saludos cordiales,\n[Tu Nombre/Nombre de tu Empresa]",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Correo de contacto para "${recipient_type}" generado con éxito.`,
      action_details: {
        recipient_type,
        generated_email: emailContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in emailOutreachSender:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al crear el correo de contacto: ${errorMessage}` }, { status: 200 });
  }
}