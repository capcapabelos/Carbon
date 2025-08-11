// app/api/integrations/content/emailGenerator/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ RECIBIMOS LOS CAMPOS CORRECTOS Y ESTANDARIZADOS
  const { topic, generatedContent, tone } = await req.json();

  // ✅ VALIDAMOS LOS NUEVOS PARÁMETROS
  if (!topic || !generatedContent) {
    // Mensaje de error actualizado para reflejar los nuevos campos esperados.
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, generatedContent.' }, { status: 400 });
  }

  try {
    // La lógica ahora usa las nuevas variables.
    console.log(`EmailGenerator: Procesando email con asunto "${topic}" para el usuario ${userId}.`);

    const emailData = {
      subject: topic,
      body: generatedContent,
      tone: tone || 'neutral',
    };

    return NextResponse.json({
      status: "success",
      message: `Borrador de email con asunto "${topic}" procesado con éxito.`,
      action_details: {
        generated_email: emailData,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in emailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al procesar el email: ${errorMessage}` }, { status: 500 });
  }
}