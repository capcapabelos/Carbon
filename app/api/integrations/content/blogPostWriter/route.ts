// En app/api/integrations/content/blogPostWriter/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ RECIBIMOS LOS CAMPOS CORRECTOS: Alineados con el modal y la herramienta.
  const { topic, generatedContent, tone, keywords } = await req.json();

  if (!topic || !generatedContent) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, generatedContent.' }, { status: 400 });
  }

  try {
    // La lógica aquí ya no es generar, sino PROCESAR el contenido final.
    // Por ejemplo, guardarlo en una base de datos, publicarlo, etc.
    // Por ahora, solo lo mostraremos en la consola.
    console.log(`BlogPostWriter: Procesando artículo de blog para el usuario ${userId}.`);
    console.log(`Título: ${topic}`);
    console.log(`Tono: ${tone || 'No especificado'}`);
    console.log(`Contenido Recibido: ${generatedContent.substring(0, 100)}...`);

    // Simulamos una acción exitosa.
    const finalResult = {
      title: topic,
      content: generatedContent,
      status: "procesado_correctamente"
    };

    return NextResponse.json({
      status: "success",
      message: `Artículo de blog sobre "${topic}" procesado con éxito.`,
      action_details: { // Devolvemos los detalles de la acción completada.
        topic: finalResult.title,
        finalContent: finalResult.content,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in blogPostWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al procesar el artículo de blog: ${errorMessage}` }, { status: 500 });
  }
}