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
      Eres un resumidor de intenciones experto. Tu única tarea es examinar la siguiente consulta del usuario y generar un resumen extremadamente conciso de lo que el usuario está pidiendo o intentando hacer. No añadas preámbulos, no te refieras a ti mismo, y no incluyas el texto literal. El resumen debe ser muy corto y directo, sin mencionar el pasado.

      Ejemplo: "Quiero vender mis productos en mi tienda web. ¿Cómo puedo optimizar la experiencia de usuario para maximizar las ventas?"
      Resumen: "Optimización de ventas en e-commerce."
      
      Ejemplo: "Analizar las tendencias de compras para mejorar el inventario."
      Resumen: "Análisis de tendencias de inventario."

      Consulta actual: "${prompt}"
      Resumen:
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