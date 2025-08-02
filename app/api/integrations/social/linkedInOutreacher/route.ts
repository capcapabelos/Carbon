// app/api/integrations/social/linkedInOutreacher/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { connection_name, purpose, mutual_interest_or_connection, call_to_action } = await req.json();

  if (!connection_name || !purpose || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: connection_name, purpose, call_to_action.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera un correo de contacto personalizado para LinkedIn.
    console.log(`LinkedInOutreacher: Generando mensaje para ${connection_name} con propósito "${purpose}".`);

    let messageContent = `Hola ${connection_name},\n\n`;
    messageContent += `Me gustaría conectar contigo. Vi tu perfil y me interesó mucho tu trabajo en [algo relevante]. `;
    if (mutual_interest_or_connection) {
      messageContent += `Además, noté que tenemos en común ${mutual_interest_or_connection}. `;
    }
    messageContent += `Mi propósito al contactarte es ${purpose}. `;
    messageContent += `¿Te gustaría ${call_to_action}?`;

    const linkedInMessage = {
      recipient: connection_name,
      purpose: purpose,
      generated_message: messageContent,
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Mensaje de LinkedIn generado con éxito para ${connection_name}.`,
      action_details: {
        connection_name,
        linkedIn_message: linkedInMessage,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in linkedInOutreacher:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el mensaje de LinkedIn: ${errorMessage}` }, { status: 200 });
  }
}