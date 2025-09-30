// app/api/integrations/openai/imageGenerator/route.ts 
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
    // REAL action logic: Call to the OpenAI (DALL-E) API 
    console.log(`ImageGenerator: Generating image for user ${userId} with the prompt: "${prompt}".`); 

    const response = await fetch('https://api.openai.com/v1/images/generations', { 
      method: 'POST', 
      headers: { 
        'Content-Type': 'application/json', 
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`, 
      }, 
      body: JSON.stringify({ 
        model: "dall-e-3", // The model you want to use 
        prompt: prompt, 
        n: 1, // Number of images to generate 
        size: "1024x1024", // Image size 
      }), 
    }); 

    if (!response.ok) { 
      throw new Error(`API Error: ${response.status} - ${await response.text()}`); 
    } 

    const data = await response.json(); 
    const generatedImageUrl = data.data[0].url; // La URL real generada por la API 

    // ====================================================================================
    // ⭐ INICIO DE LA MODIFICACIÓN: Inclusión del tag Markdown
    // 
    // 1. Creamos la representación Markdown de la imagen.
    // Usamos el prompt como texto alternativo (alt text).
    const imageMarkdown = `![Imagen generada para: ${prompt}](${generatedImageUrl})`;

    // 2. Creamos el mensaje de confirmación que el frontend recibirá.
    // Este mensaje contiene el tag Markdown, el cual es crucial para que 
    // `ChatCiro` en el frontend pueda extraer la URL y renderizar la imagen.
    // El frontend separará este tag del resto del texto.
    const successMessage = `✅ ¡Imagen generada! Aquí tienes el resultado: \n\n${imageMarkdown}`;
    // ====================================================================================

    const imageDetails = { 
      prompt_used: prompt, 
      style_applied: style || 'fotorrealista', 
      aspect_ratio_used: aspect_ratio || '1:1', 
      generated_url: generatedImageUrl, // La URL real
      notes: "" 
    }; 

    return NextResponse.json({ 
      status: "success", 
      // ⭐ Usamos el nuevo mensaje que contiene el tag Markdown
      message: successMessage,
      action_details: { 
        generated_image: imageDetails, 
      } 
    }, { status: 200 }); 

  } catch (error: any) { 
    console.error('Error in imageGenerator:', error.message || error); 
    const errorMessage = error.message || 'Unknown error.'; 
    // En caso de error, mantenemos el mensaje como texto plano ya que no hay imagen que mostrar.
    return NextResponse.json({ status: "error", message: `Error generating the image: ${errorMessage}` }, { status: 200 }); 
  } 
}