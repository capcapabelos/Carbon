// app/api/integrations/social/commentResponder/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { comment_text, platform, response_type } = await req.json();

  if (!comment_text || !platform) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: comment_text, platform.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Responde comentarios en redes sociales.
    // Esto implicaría usar un LLM para generar la respuesta personalizada
    // y luego la API de la plataforma social correspondiente para publicarla.
    console.log(`CommentResponder: Respondiendo comentario en ${platform} para el usuario ${userId}: "${comment_text}".`);

    let generatedResponse = '';
    switch (response_type) {
      case 'agradecimiento':
        generatedResponse = `¡Muchas gracias por tu comentario en ${platform}! Nos alegra que te guste.`;
        break;
      case 'informacion':
        generatedResponse = `Gracias por preguntar en ${platform}. Aquí tienes la información: [detalles relevantes].`;
        break;
      case 'resolucion':
        generatedResponse = `Lamentamos tu inconveniente en ${platform}. Por favor, contáctanos por DM para ayudarte mejor.`;
        break;
      case 'promocion':
        generatedResponse = `¡Gracias por tu interés en ${platform}! Echa un vistazo a nuestra última oferta aquí: [enlace].`;
        break;
      default:
        generatedResponse = `Gracias por tu comentario en ${platform}. Valoramos tu opinión.`;
    }

    return NextResponse.json({
      status: "success",
      message: `Respuesta generada con éxito para el comentario en ${platform}.`,
      action_details: {
        platform_used: platform,
        original_comment: comment_text,
        generated_response: generatedResponse,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in commentResponder:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al responder al comentario: ${errorMessage}` }, { status: 200 });
  }
}