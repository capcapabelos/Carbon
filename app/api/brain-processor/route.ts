import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';
import supabaseAdmin from '@/lib/db/client';
import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding'; // Importamos la función de guardar embeddings

// Inicializa el cliente de OpenAI.
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Este nuevo endpoint intermedio recibirá la pregunta y la respuesta.
export async function POST(req: NextRequest) {
  try {
    const { userId, storeKey, question, answer } = await req.json();

    if (!userId || !storeKey || !question || !answer) {
      return NextResponse.json({ success: false, error: 'Missing required fields: userId, storeKey, question, answer' }, { status: 400 });
    }

    // 1. Llama al LLM para procesar y contextualizar la respuesta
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
      Ejemplo 2:
      Pregunta: "¿Qué tipo de clientes son los más valiosos para tu negocio?"
      Respuesta del usuario: "Los clientes que compran productos de alta gama y que vuelven cada dos meses."
      Salida esperada: "El usuario describe a sus clientes más valiosos como aquellos que compran productos de alta gama y que realizan compras recurrentes cada dos meses."

      ---
      Pregunta: "${question}"
      Respuesta del usuario: "${answer}"
      Salida:
    `;

    console.log(`🧠 [Brain Processor] Procesando pregunta y respuesta con LLM.`)

    const response = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [{ role: 'user', content: processingPrompt }],
      temperature: 0.2, // Baja la temperatura para respuestas concisas y directas.
      max_tokens: 150,
    });

    const processedContent = response.choices[0]?.message?.content?.trim() || 'No se pudo procesar la respuesta del usuario.';

    // 2. Llama al endpoint /api/brain para guardar la información procesada
    // Simula una llamada a tu endpoint /api/brain.
    // NOTA: En un entorno de producción, sería más eficiente mover la lógica de
    // guardar el brain (la función `POST`) a una función de utilidad y llamarla
    // directamente aquí para evitar una llamada de red interna.
    const payload = {
      userId: userId,
      storeKey: storeKey,
      type: 'text',
      title: question, // Usamos la pregunta original como título
      content: processedContent, // Guardamos la respuesta procesada aquí
      source: 'daily-question',
      category: 'knowledge'
    };

    console.log(`✅ [Brain Processor] Contenido procesado, listo para guardar: "${processedContent}"`)

    // Aquí, en lugar de hacer un `fetch`, llamamos directamente a la lógica de tu `api/brain/route.ts`
    // que se encarga de guardar en Supabase. Dado que no puedo modificar tus archivos,
    // voy a simular la llamada HTTP, pero el método de llamada directa es el preferido.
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

    console.log(`🧠 [Brain Processor] Respuesta procesada guardada con éxito.`)
    return NextResponse.json({ success: true, message: 'Answer processed and saved successfully.' });

  } catch (error) {
    console.error('❌ Error general en el endpoint de procesamiento del brain:', error);
    return NextResponse.json({ success: false, error: 'Failed to process and save the answer.' }, { status: 500 });
  }
}