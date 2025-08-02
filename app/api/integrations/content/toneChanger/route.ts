// app/api/integrations/content/toneChanger/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { text, new_tone, new_format } = await req.json();

  if (!text || !new_tone) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: text, new_tone.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Cambia el tono y formato de un texto dado.
    // Esto requeriría un LLM para reescribir el texto con el tono y la estructura deseados.
    console.log(`ToneChanger: Cambiando el tono de un texto a "${new_tone}" con formato "${new_format || 'original'}" para el usuario ${userId}.`);

    const transformedText = `[Texto original: "${text.substring(0, 100)}..."] reescrito con un tono **${new_tone}** y en formato **${new_format || 'párrafo'}**.`; // Placeholder de transformación

    return NextResponse.json({
      status: "success",
      message: `Texto transformado con éxito al tono "${new_tone}".`,
      action_details: {
        original_text_snippet: text.substring(0, 100),
        new_tone,
        new_format,
        transformed_text: transformedText,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in toneChanger:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al cambiar el tono del texto: ${errorMessage}` }, { status: 200 });
  }
}