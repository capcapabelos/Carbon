// app/api/assistant/sofia/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askSofia } from '@/lib/ai/clients/askSofia';
import { detectSofiaIntent } from '@/lib/ai/intent/sofia';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
// Importamos ChatMessage para usar el tipo correcto
import type { ChatMessage } from '@/lib/ai/types'; // ✅ Importar ChatMessage

export async function POST(req: NextRequest) {
  const { prompt, userId, history } = await req.json();

  if (!prompt) {
    return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
  }

  const intent = detectSofiaIntent(prompt, true);

  // 🔍 Buscar configuración del usuario para Sofía
  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'sofia'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Sofia:', err); // Mensaje específico para Sofía
  }

  // 🔍 Detectar si el mensaje es trivial
  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  // ✅ CLAVE: Calcula la longitud del historial de chat, contando solo mensajes de usuario
  // También aseguramos que los roles sean los tipos literales correctos aquí.
  const processedHistory: ChatMessage[] = history
    ? history.map((msg: { role: string; content: string }) => ({
        role: msg.role === 'user' ? 'user' : msg.role === 'assistant' ? 'assistant' : 'system', // ✅ Aserción de tipo literal
        content: msg.content,
      }))
    : [];

  const userMessagesInHistory = processedHistory.filter((msg: ChatMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;
  // --------------------------------------------------------

  // ✅ NUEVA LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  let finalHistoryForLLM: ChatMessage[] = []; // ✅ Usar ChatMessage[] directamente
  
  // Si no es un prompt trivial Y hay historial recibido del cliente
  if (!isTrivialPrompt && processedHistory.length > 0) { // Usamos processedHistory
      // Si el historial tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      if (processedHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedHistory.length} mensajes recibido. Resumiendo a "papilla" para Sofía...`);
          finalHistoryForLLM = await summarizeChatHistory(processedHistory); // ✅ Pasar processedHistory
          console.log('✅ API: Historial FINAL "papilla" para Sofía:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          finalHistoryForLLM = processedHistory; // ✅ Pasar processedHistory directamente
          console.log('✅ API: Historial para Sofía enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }
  // Si isTrivialPrompt es true, finalHistoryForLLM seguirá siendo [], lo cual es correcto.


  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  // Solo lo generamos si el prompt del usuario no es trivial.
  // La lógica de si es el "primer mensaje" para el saludo reside ahora completamente en getSystemPromptWithBrain.
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'sofia', // Asegúrate de que este ID coincida con el nombre del asistente
      roleDescription: 'an AI marketing assistant for ecommerce stores', // Rol específico de Sofía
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
    systemPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt); // Puedes comentar esto si ya no lo necesitas

  try {
    // ✅ Pasa el historial PROCESADO (potencialmente resumido)
    // askSofia ahora devolverá un ReadableStream directamente.
    const stream = await askSofia(prompt, intent, finalHistoryForLLM, systemPrompt); // ✅ Aquí finalHistoryForLLM ya es ChatMessage[]
    
    // Devuelve el stream como respuesta.
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain', // O 'text/event-stream' si usaras SSE, pero para el cliente lo leeremos como texto plano
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Sofía API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}