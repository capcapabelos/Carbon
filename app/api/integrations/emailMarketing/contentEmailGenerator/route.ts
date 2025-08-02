// app/api/integrations/emailMarketing/contentEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { topic, key_learnings, call_to_action } = await req.json();

  if (!topic || !key_learnings || key_learnings.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, key_learnings.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera correos educativos o informativos para suscriptores.
    console.log(`ContentEmailGenerator: Generando correo de contenido sobre "${topic}" para el usuario ${userId}.`);

    const emailContent = {
      subject: `[Contenido de Valor] Todo lo que necesitas saber sobre ${topic}`,
      greeting: "Hola [Nombre Suscriptor],",
      body: `Hoy queremos profundizar en el tema de "${topic}". Hemos preparado una guía con los puntos clave que te ayudarán a entenderlo mejor:\n\n` +
            key_learnings.map((learning: string) => `- ${learning}`).join('\n') +
            `\n\nEsperamos que este contenido te sea de gran utilidad.`,
      call_to_action_text: call_to_action || 'Explorar más',
      closing: "Saludos,\nEl equipo de [Tu Marca]",
    }; // Placeholder para la generación de contenido

    return NextResponse.json({
      status: "success",
      message: `Correo de contenido sobre "${topic}" generado con éxito.`,
      action_details: {
        topic,
        generated_email: emailContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in contentEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el correo de contenido: ${errorMessage}` }, { status: 200 });
  }
}