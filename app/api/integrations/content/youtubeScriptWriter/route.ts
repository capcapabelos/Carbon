// app/api/integrations/content/youtubeScriptWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // Desestructuramos los parámetros del cuerpo de la petición.
  const { topic, length, keywords, tone, details } = await req.json();

  // ⚠️ ELIMINA ESTA LÍNEA DE VALIDACIÓN ESTRICTA
  // if (!topic || !details) {
  //   return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, details.' }, { status: 400 });
  // }

  try {
    console.log(`YouTubeScriptWriter: Generando guion de YouTube para el tema "${topic}" con los detalles: "${details}".`);

    // Lógica real de la acción.
    const generatedScript = `
      # Guion de YouTube: ${topic || 'Tema del Video'}
      
      ## Introducción (0:00 - 0:30)
      (Música animada)
      ¡Hola a todos y bienvenidos! En el video de hoy vamos a sumergirnos en ${topic || 'un tema fascinante'}. ${details ? `Si buscas ${details}, este video es para ti.` : ''} ¡Comencemos!
      
      ## Puntos Clave
      - **Punto 1:** [Contenido del primer punto].
      - **Punto 2:** [Contenido del segundo punto].
      - **Punto 3:** [Contenido del tercer punto].
      
      ## Conclusión
      En resumen, hemos visto cómo ${topic || 'este tema'} puede ayudarte a ${details || 'lograr tus objetivos'}.
      
      ## Llamada a la acción (CTA)
      Si te ha gustado este video, no olvides ${details && details.toLowerCase().includes('suscribirte') ? '' : 'suscribirte, '} darle like y activar la campanita para no perderte nada. ¡Nos vemos en el próximo video!
      
      **Tono:** ${tone || 'informativo'}
      **Duración estimada:** ${length || 'No especificada'}
    `; 
    
    return NextResponse.json({
      status: "success",
      message: `Guion de YouTube generado con éxito para el tema "${topic}".`,
      action_details: {
        contentType: "Guion de YouTube",
        topic: topic,
        generatedContent: generatedScript,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in youtubeScriptWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el guion de YouTube: ${errorMessage}` }, { status: 200 });
  }
}