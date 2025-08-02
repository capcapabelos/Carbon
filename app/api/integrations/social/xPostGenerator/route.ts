// app/api/integrations/social/xPostGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { content_idea, keywords, tone } = await req.json();

  if (!content_idea) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: content_idea.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea una publicación para Twitter (X).
    console.log(`XPostGenerator: Generando post para X sobre "${content_idea}" con tono "${tone || 'informativo'}".`);

    const xPost = {
      text: `"${content_idea}" - Una reflexión ${tone || 'interesante'}. ${tone === 'pregunta' ? '¿Qué piensas?' : ''} \n\n` +
            (keywords && keywords.length > 0 ? keywords.map((k: string) => `#${k.replace(/\s/g, '')}`).join(' ') : '#XPost #Tendencias'),
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Publicación para X (Twitter) generada con éxito sobre "${content_idea}".`,
      action_details: {
        content_idea,
        x_post_content: xPost,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in xPostGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el post para X: ${errorMessage}` }, { status: 200 });
  }
}