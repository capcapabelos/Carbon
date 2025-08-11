// app/api/integrations/product/manualGenerator/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // --- MODIFICACIÓN CLAVE ---
  // Cambiamos los nombres de los parámetros para que coincidan con los del modal.
  const { topic, generatedContent, tone } = await req.json();

  // --- VALIDACIÓN ACTUALIZADA ---
  // Ahora validamos los nuevos parámetros. 'topic' será el nombre del producto
  // y 'generatedContent' contendrá las características.
  if (!topic || !generatedContent) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic (product name), generatedContent (features).' }, { status: 400 });
  }

  try {
    // La lógica de negocio ahora usa las nuevas variables.
    console.log(`ProductManualGenerator: Generating manual for "${topic}" for user ${userId}.`);

    const manualContent = {
      title: `Manual de Usuario: ${topic}`,
      introduction: `Bienvenido al manual de su nuevo ${topic}. Esta guía le ayudará a sacar el máximo partido a su producto.`,
      // Usamos 'generatedContent' como la base para el cuerpo del manual.
      usage_guide: generatedContent,
      // El 'tone' puede ser usado para ajustar la redacción del LLM en una implementación real.
      style_notes: `El tono solicitado es: ${tone || 'neutral'}.`,
      conclusion: `Esperamos que disfrute usando su ${topic}.`,
    };

    return NextResponse.json({
      status: "success",
      message: `User manual for "${topic}" successfully generated.`,
      action_details: {
        product_name: topic, // Devolvemos el nombre del producto para consistencia
        generated_manual: manualContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in productManualGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating product manual: ${errorMessage}` }, { status: 200 });
  }
}