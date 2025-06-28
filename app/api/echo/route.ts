// app/api/assistant/echo/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askEcho } from '@/lib/ai/clients/askEcho';
import { detectEchoIntent } from '@/lib/ai/intent/echo';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';

export async function POST(req: NextRequest) {
  const { prompt, userId, history } = await req.json(); // `history` es el array de mensajes previos

  if (!prompt) {
    return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
  }

  const intent = detectEchoIntent(prompt, true);

  // 🔍 Obtener preferencias del usuario
  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'echo'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Echo:', err);
  }

  // 🔍 Detectar si el mensaje es trivial (ej: "gracias", "ok", "👌", etc.)
  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  // ✅ CLAVE: Calcula la longitud del historial de chat
  // Si history es null/undefined, significa que es la primera interacción (longitud 0)
  const chatHistoryLength = history ? history.length : 0;

  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  // Solo lo generamos si el prompt del usuario no es trivial.
  // La lógica de si es el "primer mensaje" para el saludo reside ahora completamente en getSystemPromptWithBrain.
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'echo', // Asegúrate de que este ID coincida con el nombre del asistente
      roleDescription: 'a data analyst AI assistant for ecommerce stores',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt,
      isFirstMessage: chatHistoryLength === 0, // isFirstMessage es true solo si chatHistoryLength es 0
      chatHistoryLength: chatHistoryLength, // ✅ Pasa la longitud del historial
      accountStoreKey: 'blue', // Asegúrate de que esta sea la storeKey correcta para tus settings
    });
  } else {
    // Para prompts triviales, podemos dar un system prompt mínimo sin contexto del brain
    // Esto es para ahorrar tokens en interacciones como "gracias" o "ok".
    systemPrompt = `You are Echo, a data analyst AI assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  try {
    const output = await askEcho(prompt, intent, history, systemPrompt);
    return NextResponse.json({ output, tool: intent.tool, model: intent.model });
  } catch (err) {
    console.error('❌ Echo API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}