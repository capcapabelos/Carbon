import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { prompt, style, aspect_ratio } = await req.json();

  if (!prompt) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: prompt.' }, { status: 400 });
  }

  try {
    // Lógica REAL de la acción: Llamada a la API de OpenAI (DALL-E)
    console.log(`ImageGenerator: Generando imagen para el usuario ${userId} con el prompt: "${prompt}".`);

    const response = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "dall-e-3", // El modelo que deseas usar
        prompt: prompt,
        n: 1, // Número de imágenes a generar
        size: "1024x1024", // Tamaño de la imagen
      }),
    });

    if (!response.ok) {
      throw new Error(`Error de la API: ${response.status} - ${await response.text()}`);
    }

    const data = await response.json();
    const generatedImageUrl = data.data[0].url; // La URL de la imagen generada por la API

    const imageDetails = {
      prompt_used: prompt,
      style_applied: style || 'fotorrealista',
      aspect_ratio_used: aspect_ratio || '1:1',
      generated_url: generatedImageUrl, // Utiliza la URL real
      notes: "Imagen generada por la API de OpenAI."
    };

    return NextResponse.json({
      status: "success",
      message: `Imagen generada con éxito para el prompt: "${prompt}".`,
      action_details: {
        generated_image: imageDetails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in imageGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la imagen: ${errorMessage}` }, { status: 200 });
  }
}