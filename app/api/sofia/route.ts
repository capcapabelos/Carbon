// app/api/assistant/sofia/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askSofia } from '@/lib/ai/clients/askSofia';
import { detectSofiaIntent } from '@/lib/ai/intent/sofia';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage } from '@/lib/ai/types'; // Importar ChatMessage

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
    console.warn('⚠️ No assistant_settings found for Sofia:', err);
  }

  // 🔍 Detectar si el mensaje es trivial
  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  // ✅ CLAVE: Procesar el historial recibido del cliente y asegurar los tipos.
  // IMPORTANTE: Filtrar los mensajes de 'system' antes de pasarlos para resumen
  // o para contar la longitud del historial de chat conversacional.
  const processedHistory: ChatMessage[] = history
    ? history.map((msg: { role: string; content: string }) => ({
        // Aseguramos que el role sea uno de los tipos literales esperados
        role: msg.role === 'user' ? 'user' : msg.role === 'assistant' ? 'assistant' : 'system',
        content: msg.content,
      }))
    : [];

  // ✅ Filtramos para `summarizeChatHistory` y `chatHistoryLength`
  // Solo los mensajes de 'user' y 'assistant' son relevantes para el historial conversacional.
  const conversationalHistory = processedHistory.filter(
    (msg) => msg.role === 'user' || msg.role === 'assistant'
  );

  const userMessagesInHistory = conversationalHistory.filter((msg: ChatMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;
  // --------------------------------------------------------

  // ✅ NUEVA LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  let finalHistoryForLLM: ChatMessage[] = [];
  
  // Si no es un prompt trivial Y hay historial conversacional
  if (!isTrivialPrompt && conversationalHistory.length > 0) {
      // Si el historial conversacional tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      if (conversationalHistory.length > 2) {
          console.log(`💬 API: Historial de ${conversationalHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Sofía...`);
          // ✅ Pasamos solo el historial conversacional a summarizeChatHistory
          // Aquí summarizeChatHistory recibirá el tipo correcto (sin 'system' roles)
          finalHistoryForLLM = await summarizeChatHistory(conversationalHistory);
          console.log('✅ API: Historial FINAL "papilla" para Sofía:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          finalHistoryForLLM = conversationalHistory; // ✅ Pasamos el historial conversacional directamente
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
      assistantId: 'sofia',
      roleDescription: 'an AI marketing assistant for ecommerce stores',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt,
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  try {
    const stream = await askSofia(prompt, intent, finalHistoryForLLM, systemPrompt);
    
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Sofía API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}