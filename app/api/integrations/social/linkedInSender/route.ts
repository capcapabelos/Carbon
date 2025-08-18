// app/api/integrations/social/linkedInSender/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { connection_name, message_body } = await req.json();

  if (!connection_name || !message_body) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: connection_name, message_body.' }, { status: 400 });
  }

  try {
    // Aquí iría la lógica real para enviar el mensaje a través de la API de LinkedIn.
    // Este es un ejemplo de la acción final.
    console.log(`LinkedInSender: Enviando el siguiente mensaje a ${connection_name}:`);
    console.log(`Cuerpo del mensaje: "${message_body}"`);
    console.log("-----------------------------------------");
    console.log("Simulando envío exitoso del mensaje...");

    const action_details = {
      recipient: connection_name,
      message_sent: message_body,
      status: "sent"
    };

    return NextResponse.json({
      status: "success",
      message: `El mensaje ha sido enviado con éxito a ${connection_name} en LinkedIn.`,
      action_details: action_details
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in linkedInSender:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al enviar el mensaje de LinkedIn: ${errorMessage}` }, { status: 200 });
  }
}