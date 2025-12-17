// app/api/integrations/image/generate/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// --- CONFIGURACIÓN DE SUPABASE ---
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY; 
const SUPABASE_BUCKET_NAME = 'generated-images'; 

// --- TIPADO PARA GOOGLE GEMINI API ---
// Definimos interfaces para que TypeScript entienda la respuesta de la API
interface GeminiPart {
    text?: string;
    inlineData?: {
        mimeType: string;
        data: string;
    };
}

interface GeminiCandidate {
    content: {
        parts: GeminiPart[];
    };
}

interface GeminiResponse {
    candidates?: GeminiCandidate[];
}

// Configuración de la API de Google
const GOOGLE_IMAGE_MODEL = "gemini-2.5-flash-image"; 
const GOOGLE_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export async function POST(req: NextRequest) {
    const userId = req.headers.get('X-User-Id');
    const apiKey = process.env.GEMINI_API_KEY;

    if (!userId) {
        return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
    }

    if (!apiKey) {
        return NextResponse.json({ status: "error", message: 'GEMINI_API_KEY environment variable not set.' }, { status: 500 });
    }
    
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !SUPABASE_BUCKET_NAME) {
        return NextResponse.json({ 
            status: "error", 
            message: 'Supabase environment variables (URL, SERVICE_KEY, or BUCKET_NAME) not set for storage.' 
        }, { status: 500 });
    }

    // Inicializar el cliente de Supabase con Service Role Key
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

    const { prompt, style, aspect_ratio } = await req.json();

    if (!prompt) {
        return NextResponse.json({ status: "error", message: 'Missing required parameter: prompt.' }, { status: 400 });
    }

    try {
        // 1. Llamada a la API de Google (Generación de imagen)
        console.log(`ImageGenerator: Generating image for user ${userId} with the prompt: "${prompt}"`);
        const finalUrl = `${GOOGLE_API_BASE_URL}/${GOOGLE_IMAGE_MODEL}:generateContent?key=${apiKey}`;
        
        const finalResponse = await fetch(finalUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
            }),
        });

        if (!finalResponse.ok) {
            const errorText = await finalResponse.text();
            throw new Error(`Google API Error: ${finalResponse.status} - ${errorText}`);
        }

        // Tipamos la respuesta de la API
        const data = (await finalResponse.json()) as GeminiResponse;
        
        // 2. Extracción de datos Base64 y Bufferización
        // ⭐ SOLUCIÓN AL ERROR: Tipamos explícitamente 'p' como GeminiPart
        const imagePart = data.candidates?.[0]?.content?.parts?.find((p: GeminiPart) => 
            p.inlineData && p.inlineData.mimeType.startsWith('image/')
        );
        
        if (!imagePart || !imagePart.inlineData) {
             throw new Error('No se encontró una imagen en la respuesta del modelo.');
        }

        const imageBase64Data = imagePart.inlineData.data;
        const mimeType = imagePart.inlineData.mimeType;
        const extension = mimeType.split('/')[1] || 'png';
        const imageBuffer = Buffer.from(imageBase64Data, 'base64');
        const filename = `generated-images/${userId}/${Date.now()}.${extension}`;

        // 3. Subida de la imagen a Supabase Storage
        const { error: uploadError } = await supabase.storage
            .from(SUPABASE_BUCKET_NAME)
            .upload(filename, imageBuffer, {
                contentType: mimeType,
                upsert: true,
            });

        if (uploadError) {
            throw new Error(`Supabase Upload Error: ${uploadError.message}`);
        }

        // 4. Obtención de la URL pública
        const { data: publicUrlData } = supabase.storage
            .from(SUPABASE_BUCKET_NAME)
            .getPublicUrl(filename);
            
        const shortPublicUrl = publicUrlData.publicUrl;

        if (!shortPublicUrl) {
            throw new Error('No se pudo obtener la URL pública de Supabase.');
        }

        // 5. Construcción de la respuesta de éxito
        const successMessage = `✅ ¡Imagen generada por Google Gemini Image! Aquí tienes el resultado: \n\n![Imagen generada](${shortPublicUrl})`;
        const imageDetails = { 
            prompt_used: prompt, 
            style_applied: style || 'predeterminado', 
            aspect_ratio_used: aspect_ratio || '1:1',
            generated_url: shortPublicUrl,
            notes: `Imagen almacenada en Supabase Storage` 
        }; 

        return NextResponse.json({ 
            status: "success", 
            message: successMessage,
            action_details: { generated_image: imageDetails } 
        }, { status: 200 }); 

    } catch (error: any) { 
        console.error('Error in imageGenerator (API or Supabase Upload):', error.message || error); 
        const errorMessage = error.message || 'Unknown error.'; 
        return NextResponse.json({ 
            status: "error", 
            message: `Error generating or storing the image: ${errorMessage}` 
        }, { status: 200 }); 
    } 
}