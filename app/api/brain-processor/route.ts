import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Lista de preguntas de onboarding de Nivel 1 (debe ser la misma que en el otro endpoint)
const initialOnboardingQuestions = [
  '¿Cuál es tu nicho de mercado y a qué tipo de clientes te diriges?',
  '¿Qué productos o servicios ofreces principalmente en tu tienda online?',
  'Describe tu principal desafío actual en el negocio. ¿Es marketing, logística o algo más?',
];

// Etiquetas de nivel para el sistema de conocimiento progresivo
const knowledgeCategories = [
  'onboarding-general',
  'onboarding-nivel-2',
  'onboarding-nivel-3',
  'onboarding-nivel-4',
];

export async function POST(req: NextRequest) {
  try {
    const { userId, storeKey, question, answer } = await req.json();

    if (!userId || !storeKey || !question || !answer) {
      return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
    }

    // Paso 1: Determinar la categoría de la respuesta de forma dinámica
    let categoryToAssign = 'knowledge'; // Categoría por defecto para preguntas no marcadas
    
    // Verificamos si la pregunta es de onboarding inicial
    const isInitialOnboarding = initialOnboardingQuestions.includes(question);

    if (isInitialOnboarding) {
        categoryToAssign = 'onboarding-general';
    } else {
        // Si no es una pregunta inicial, buscamos el nivel de conocimiento actual del usuario
        for (let i = knowledgeCategories.length - 1; i >= 0; i--) {
            const { data: responses } = await supabaseAdmin
                .from('brain_items')
                .select('id')
                .eq('user_id', userId)
                .eq('store_key', 'blue')
                .eq('category', knowledgeCategories[i]);
            
            if (responses && responses.length > 0) {
                // Encontramos la categoría más alta, asignamos la siguiente
                if (i + 1 < knowledgeCategories.length) {
                    categoryToAssign = knowledgeCategories[i + 1];
                }
                break;
            }
        }
    }

    const processingPrompt = `
      Eres un extractor de conocimiento experto para un asistente de inteligencia artificial. Tu tarea es analizar una pregunta que un usuario respondió sobre su negocio de e-commerce y reescribir la respuesta de forma concisa y en tercera persona. La nueva versión debe ser una frase narrativa que se centre en la información clave que el usuario proporcionó.

      **Instrucciones:**
      - El formato de la salida debe ser: "El usuario menciona que..."
      - No repitas la pregunta original.
      - Extrae solo la información relevante de la respuesta del usuario.
      - La salida debe ser una sola oración.
      - El objetivo es generar una pieza de conocimiento directamente utilizable para un asistente.

      ---
      Ejemplo 1:
      Pregunta: "¿Qué obstáculos has enfrentado al tratar de expandir tu tienda en línea y cómo los has superado?"
      Respuesta del usuario: "Mis mayores desafíos han sido a la hora de organizar mi inventario y conseguir nuevos clientes."
      Salida esperada: "El usuario menciona que uno de sus mayores desafíos al expandir su tienda en línea fue organizar el inventario y conseguir nuevos clientes."

      ---
      Pregunta: "${question}"
      Respuesta del usuario: "${answer}"
      Salida:
    `;

    const response = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [{ role: 'user', content: processingPrompt }],
      temperature: 0.2,
      max_tokens: 150,
    });

    const processedContent = response.choices[0]?.message?.content?.trim() || 'No se pudo procesar la respuesta del usuario.';

    const payload = {
      userId: userId,
      storeKey: storeKey,
      type: 'text',
      title: question,
      content: processedContent,
      source: 'daily-question',
      category: categoryToAssign, // ✅ Asignamos la categoría de forma dinámica
    };

    const brainResponse = await fetch(`${req.nextUrl.origin}/api/brain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const brainResult = await brainResponse.json();

    if (!brainResult.success) {
      console.error('❌ Error al guardar en el brain:', brainResult.error);
      return NextResponse.json({ success: false, error: brainResult.error }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'Answer processed and saved successfully.' });
  } catch (error) {
    console.error('❌ Error general en el endpoint de procesamiento del brain:', error);
    return NextResponse.json({ success: false, error: 'Failed to process and save the answer.' }, { status: 500 });
  }
}