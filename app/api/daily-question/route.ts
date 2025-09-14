// /api/daily-question/route.ts
import { NextResponse, NextRequest } from 'next/server';
import OpenAI from 'openai';

// Asegúrate de que la clave de la API de OpenAI se cargue desde las variables de entorno de forma segura.
// NO coloques la clave directamente en el código.
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// El endpoint debe responder a solicitudes GET para obtener la pregunta del día.
export async function GET(req: NextRequest) {
  try {
    const dailyQuestionPrompt = `
      Eres un asistente de Storely Brain. Tu tarea es generar una pregunta corta y concisa, de no más de 20 palabras, para un dueño de una tienda de comercio electrónico. La pregunta debe ser abierta y animar al usuario a compartir información personal sobre su negocio. El objetivo es que las respuestas sirvan como conocimiento vitalicio para un asistente de IA.

      Ejemplo 1:
      ¿Cuáles son los productos más vendidos en tu tienda y por qué crees que son tan populares?

      Ejemplo 2:
      Describe tu cliente ideal: ¿qué edad tiene, qué le interesa y cuáles son sus puntos débiles al comprar?

      Ejemplo 3:
      ¿Qué estrategias de marketing has utilizado en el último mes que te han dado los mejores resultados?

      Genera una pregunta original, sin preámbulos, que un dueño de e-commerce pueda responder para ayudarnos a entender mejor su negocio.

      Pregunta:
    `;

    const response = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [{ role: 'user', content: dailyQuestionPrompt }],
      temperature: 0.9, // Aumentamos la temperatura para fomentar la creatividad y variedad en las preguntas
      max_tokens: 50, // Ajustado para preguntas concisas pero completas
    });

    const question = response.choices[0]?.message?.content?.trim() || 'No se pudo generar la pregunta. Inténtalo de nuevo.';
    
    // Devolvemos la pregunta en una respuesta JSON.
    return NextResponse.json({ question });
  } catch (error) {
    console.error('❌ Error en el endpoint de la pregunta diaria:', error);
    return NextResponse.json({ error: 'Error al generar la pregunta diaria' }, { status: 500 });
  }
}