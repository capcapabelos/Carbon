// app/api/assistant/tariq/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askTariq } from '@/lib/ai/clients/askTariq';
import { detectTariqIntent } from '@/lib/ai/intent/tariq';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory'; // ✅ IMPORTAMOS AQUÍ

export async function POST(req: NextRequest) {
  const { prompt, userId, history } = await req.json(); // `history` es el array de mensajes "crudo" del cliente (ej. hasta 10 mensajes)

  if (!prompt) {
    return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
  }

  const intent = detectTariqIntent(prompt, true);

  // 🔍 Buscar configuración del usuario para Tariq
  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'tariq'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Tariq:', err);
  }

  // 🧠 Detectar si el mensaje es trivial
  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  // ✅ CLAVE: Calcula la longitud del historial de chat, contando solo mensajes de usuario
  const userMessagesInHistory = history ? history.filter((msg: any) => msg.role === 'user').length : 0;
  const chatHistoryLength = userMessagesInHistory; // Ahora esto representa el número de preguntas del usuario.
  // --------------------------------------------------------

  // ✅ NUEVA LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  let finalHistoryForLLM: { role: string; content: string }[] = [];
  
  // Si no es un prompt trivial Y hay historial recibido del cliente
  if (!isTrivialPrompt && history && history.length > 0) {
      // Si el historial tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      if (history.length > 2) {
          console.log(`💬 API: Historial de ${history.length} mensajes recibido. Resumiendo a "papilla" para Tariq...`);
          finalHistoryForLLM = await summarizeChatHistory(history);
          console.log('✅ API: Historial FINAL "papilla" para Tariq:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          finalHistoryForLLM = history; // Pasa el historial corto directamente
          console.log('✅ API: Historial para Tariq enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }
  // Si isTrivialPrompt es true, finalHistoryForLLM seguirá siendo [], lo cual es correcto.


  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  // Solo lo generamos si el prompt del usuario no es trivial.
  // La lógica de si es el "primer mensaje" para el saludo reside ahora completamente en getSystemPromptWithBrain.
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'tariq', // Asegúrate de que este ID coincida con el nombre del asistente
      roleDescription: 'an AI customer support assistant for ecommerce businesses',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt,
      isFirstMessage: chatHistoryLength === 0, // isFirstMessage es true solo si chatHistoryLength es 0
      chatHistoryLength: chatHistoryLength, // ✅ Pasa la longitud del historial ajustado
      accountStoreKey: 'blue', // Asegúrate de que esta sea la storeKey correcta para tus settings
    });
  } else {
    // Para prompts triviales, podemos dar un system prompt mínimo sin contexto del brain
    // Esto es para ahorrar tokens en interacciones como "gracias" o "ok".
    systemPrompt = `You are Tariq, an AI customer support assistant for ecommerce businesses. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt); // Puedes comentar esto si ya no lo necesitas

  try {
    // ✅ Pasa el historial PROCESADO (potencialmente resumido)
    const output = await askTariq(prompt, intent, finalHistoryForLLM, systemPrompt);
    return NextResponse.json({
      output,
      tool: intent.tool,
      model: intent.model,
    });
  } catch (err) {
    console.error('❌ Tariq API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}