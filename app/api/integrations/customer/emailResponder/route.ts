// app/api/integrations/customer/emailResponder/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { email_content, response_tone, key_points_to_address } = await req.json();

  if (!email_content) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: email_content.' }, { status: 400 });
  }

  try {
    // Real business logic: Respond efficiently to customer emails.
    // This would typically involve an LLM to understand the email, extract key questions,
    // and formulate a personalized response in the desired tone.
    console.log(`CustomerEmailResponder: Generating email response for user ${userId} with content: "${email_content.substring(0, 50)}...".`);

    let generatedResponseSubject = 'Re: Su Consulta';
    let generatedResponseBody = '';

    if (response_tone === 'profesional') {
      generatedResponseBody = `Estimado/a cliente,\n\nAgradecemos su correo. En relación a su consulta: "${email_content.substring(0, 50)}...", le informamos lo siguiente:\n\n`;
    } else if (response_tone === 'empático') {
      generatedResponseBody = `¡Hola! Entendemos su situación respecto a: "${email_content.substring(0, 50)}...". Estamos aquí para apoyarle.\n\n`;
    } else { // Default or 'directo'
      generatedResponseBody = `Sobre su email: "${email_content.substring(0, 50)}...", esto es lo que necesita saber:\n\n`;
    }

    if (key_points_to_address && key_points_to_address.length > 0) {
      generatedResponseBody += `Hemos abordado los siguientes puntos:\n`;
      key_points_to_address.forEach((point: string) => {
        generatedResponseBody += `- ${point}: [Respuesta sobre este punto]\n`;
      });
    } else {
      generatedResponseBody += `[Respuesta generada automáticamente basada en el contenido del email].`;
    }

    const emailResponse = {
      subject: generatedResponseSubject,
      body: generatedResponseBody + `\n\nSaludos cordiales,\n[Tu Nombre/Equipo de Soporte]`,
    };

    return NextResponse.json({
      status: "success",
      message: `Email response generated successfully.`,
      action_details: {
        original_email_snippet: email_content.substring(0, 100),
        response_tone: response_tone,
        generated_email: emailResponse,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in customerEmailResponder:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating email response: ${errorMessage}` }, { status: 200 });
  }
}