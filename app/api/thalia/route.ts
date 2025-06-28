// app/api/assistant/thalia/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askThalia } from '@/lib/ai/clients/askThalia';
import { detectThaliaIntent } from '@/lib/ai/intent/thalia';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';

export async function POST(req: NextRequest) {
  const { prompt, userId, history } = await req.json(); // `history` es el array de mensajes previos

  if (!prompt) {
    return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
  }

  const intent = detectThaliaIntent(prompt, true);

  // 🔍 Obtener configuración del usuario para Thalia
  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'thalia'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Thalia:', err);
  }

  // 💬 Detectar si el mensaje es trivial
  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  // ✅ CLAVE: Calcula la longitud del historial de chat
  // Si history es null/undefined, significa que es la primera interacción (longitud 0)
  const chatHistoryLength = history ? history.length : 0;

  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  // Se genera si el prompt del usuario no es trivial.
  // La lógica de si es el "primer mensaje" para el saludo reside ahora completamente en getSystemPromptWithBrain,
  // y la info de cuenta y chunks del brain se incluyen según la lógica de getSystemPromptWithBrain.
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'thalia', // Asegúrate de que este ID coincida con el nombre del asistente
      roleDescription: 'an AI assistant specialized in ecommerce operations and management',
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
    systemPrompt = `You are Thalia, an AI assistant specialized in ecommerce operations and management. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  try {
    const output = await askThalia(prompt, intent, history, systemPrompt);
    return NextResponse.json({
      output,
      tool: intent.tool,
      model: intent.model,
    });
  } catch (err) {
    console.error('❌ Thalia API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}