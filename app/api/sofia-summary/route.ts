import { NextResponse, NextRequest } from 'next/server';
import OpenAI from 'openai';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function POST(req: NextRequest) {
  try {
    const { prompt } = await req.json();

    if (!prompt) {
      return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
    }

    const summaryPrompt = `
      Eres un creador de títulos de conversaciones. Tu tarea es generar un título corto, de no más de cinco palabras, que capture el tema principal o las palabras clave de la conversación. El título debe ser reconocible para el usuario. No añadas preámbulos.

Ejemplo 1: "Quiero vender mis productos en mi tienda web. ¿Cómo puedo optimizar la experiencia de usuario para maximizar las ventas?"
Título: "Optimización de ventas en e-commerce"

Ejemplo 2: "Quiero saber la diferencia entre un 'array' y un 'objeto' en JavaScript. Podrías darme ejemplos de su uso?"
Título: "Arrays y objetos en JavaScript"

Conversación: "${prompt}"
Título:
    `;

    const response = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo', // Usamos un modelo más rápido y económico
      messages: [{ role: 'user', content: summaryPrompt }],
      temperature: 0.3,
      max_tokens: 30, // Un número bajo para forzar la concisión
    });

    const summary = response.choices[0]?.message?.content?.trim() || 'Conversación sin título';
    
    return NextResponse.json({ summary });
  } catch (error) {
    console.error('❌ Error en el endpoint de resumen:', error);
    return NextResponse.json({ error: 'Error al generar el resumen' }, { status: 500 });
  }
}