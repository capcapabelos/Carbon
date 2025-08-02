// app/api/integrations/seo/seoBlogWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { main_keyword, secondary_keywords, topic_context, length } = await req.json();

  if (!main_keyword || !topic_context) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: main_keyword, topic_context.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Escribe un artículo de blog optimizado para SEO.
    // Esto implicaría usar un LLM para generar el contenido, asegurando la inclusión
    // de las palabras clave de forma natural, la estructura de encabezados, etc.
    console.log(`SEOBlogWriter: Escribiendo artículo de blog SEO para la palabra clave principal: "${main_keyword}".`);

    const blogPostContent = {
      title: `Guía Completa sobre ${main_keyword}: ${topic_context}`,
      meta_description: `Descubre todo sobre ${main_keyword}. ${topic_context}.`,
      headings: [
        `H1: ${main_keyword} - La Guía Definitiva`,
        `H2: ¿Qué es ${main_keyword}?`,
        `H2: Cómo ${main_keyword} Impacta en tu Negocio`,
        `H3: ${secondary_keywords && secondary_keywords[0] ? `La Importancia de ${secondary_keywords[0]}` : 'Aspectos Clave'}`,
      ],
      body_content: `[Contenido del blog aquí, enfocado en ${main_keyword} y ${topic_context}, con inclusión natural de ${secondary_keywords ? secondary_keywords.join(', ') : ''}]. La extensión será ${length || 'media'}.`,
      call_to_action: "Lee más en nuestro blog y mejora tu SEO hoy mismo.",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Artículo de blog optimizado para SEO generado con éxito para "${main_keyword}".`,
      action_details: {
        main_keyword,
        generated_blog_post: blogPostContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in seoBlogWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al escribir el blog SEO: ${errorMessage}` }, { status: 200 });
  }
}