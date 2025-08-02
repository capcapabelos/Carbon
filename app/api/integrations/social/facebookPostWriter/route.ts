// app/api/integrations/social/facebookPostWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { topic, call_to_action, tone } = await req.json();

  if (!topic) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: topic.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera una publicación para Facebook.
    console.log(`FacebookPostWriter: Generando post para Facebook sobre "${topic}" con tono "${tone || 'casual'}".`);

    const postContent = {
      text: `¡Mira esto sobre ${topic}! ${tone === 'preguntas' ? '¿Qué opinas?' : ''} \n\n${call_to_action || ''}`,
      hashtags: [`#${topic.replace(/\s/g, '')}`, '#FacebookMarketing'],
      suggested_media: `Una imagen o video relevante para ${topic}.`,
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Publicación de Facebook generada con éxito sobre "${topic}".`,
      action_details: {
        topic,
        post_content: postContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in facebookPostWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la publicación de Facebook: ${errorMessage}` }, { status: 200 });
  }
}