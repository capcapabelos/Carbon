// app/api/assistant/ciro/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askCiro } from '@/lib/ai/clients/askCiro';
import { detectCiroIntent } from '@/lib/ai/intent/ciro';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory'; // ✅ IMPORTAMOS AQUÍ

export async function POST(req: NextRequest) {
  const { prompt, userId, history } = await req.json(); // `history` es el array de mensajes "crudo" del cliente (ej. hasta 10 mensajes)

  if (!prompt) {
    return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
  }

  const intent = detectCiroIntent(prompt, true);

  // 🔍 Configuración del usuario
  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'ciro'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Ciro:', err); // Mensaje específico para Ciro
  }

  // 🔍 Detectar si el prompt es irrelevante (ej. "gracias", "ok", etc.)
  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  // ✅ CLAVE: Calcula la longitud del historial de chat, contando solo mensajes de usuario
  // userMessagesInHistory se calcula a partir del historial crudo recibido del cliente.
  const userMessagesInHistory = history ? history.filter((msg: any) => msg.role === 'user').length : 0;
  const chatHistoryLength = userMessagesInHistory; // Este es el conteo de QUERYS del usuario
  // --------------------------------------------------------

  // ✅ NUEVA LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  let finalHistoryForLLM: { role: string; content: string }[] = [];
  
  // Si no es un prompt trivial Y hay historial recibido del cliente
  if (!isTrivialPrompt && history && history.length > 0) {
      // Si el historial tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      // Esto significa que si el historial es solo [U1, A1], se envía tal cual (history.length === 2)
      // Pero si es [U1, A1, U2] o más, se resumirá.
      if (history.length > 2) {
          console.log(`💬 API: Historial de ${history.length} mensajes recibido. Resumiendo a "papilla" para Ciro...`);
          finalHistoryForLLM = await summarizeChatHistory(history);
          console.log('✅ API: Historial FINAL "papilla" para Ciro:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          finalHistoryForLLM = history; // Pasa el historial corto directamente
          console.log('✅ API: Historial para Ciro enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }
  // Si isTrivialPrompt es true, finalHistoryForLLM seguirá siendo [], lo cual es correcto.


  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  // Solo lo generamos si el prompt del usuario no es trivial.
  // La lógica de si es el "primer mensaje" para el saludo reside ahora completamente en getSystemPromptWithBrain.
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'ciro',
      roleDescription: 'an SEO and performance AI assistant for ecommerce stores',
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
    systemPrompt = `You are Ciro, an SEO and performance AI assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  try {
    // ✅ Pasa el historial PROCESADO (potencialmente resumido)
    const output = await askCiro(prompt, intent, finalHistoryForLLM, systemPrompt);
    return NextResponse.json({ output, tool: intent.tool, model: intent.model });
  } catch (err) {
    console.error('❌ Ciro API error:', err); // Mensaje de error específico para Ciro
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}