// app/api/assistant/sofia/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askSofia } from '@/lib/ai/clients/askSofia';
import { detectSofiaIntent } from '@/lib/ai/intent/sofia';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage } from '@/lib/ai/types'; // Importar ChatMessage

// Asegurarse de que el tipo Message del summarizeChatHistory
// esté alineado con lo que se le pasa.
// Si no quieres modificar summarizeChatHistory.ts para añadir 'system'
// entonces el historial que le pasas NO debe tener 'system'.
interface SummarizeMessage { // ✅ NUEVO TIPO LOCAL
  role: 'user' | 'assistant';
  content: string;
}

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
  // Filtramos y TRASFORMAMOS el historial para que coincida con el tipo esperado por summarizeChatHistory.
  const processedClientHistory: SummarizeMessage[] = history
    ? history
        .filter((msg: { role: string; content: string }) => msg.role === 'user' || msg.role === 'assistant') // ✅ Primero filtramos
        .map((msg: { role: string; content: string }) => ({
          role: msg.role === 'user' ? 'user' : 'assistant', // ✅ Luego mapeamos para asegurar el tipo literal
          content: msg.content,
        }))
    : [];

  const userMessagesInHistory = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;
  // --------------------------------------------------------

  // ✅ NUEVA LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  // finalHistoryForLLM sigue siendo ChatMessage[] porque se pasará a askSofia (que sí soporta 'system')
  let finalHistoryForLLM: ChatMessage[] = [];
  
  // Si no es un prompt trivial Y hay historial para resumir
  if (!isTrivialPrompt && processedClientHistory.length > 0) { // Usamos processedClientHistory aquí
      // Si el historial tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      if (processedClientHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Sofía...`);
          // ✅ Pasamos solo el historial conversacional a summarizeChatHistory.
          // El resultado de summarizeChatHistory es Message[], lo cual es asignable a ChatMessage[]
          // (ya que ChatMessage es un superconjunto de Message).
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory); // ✅ Pasar processedClientHistory
          console.log('✅ API: Historial FINAL "papilla" para Sofía:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          // Aquí necesitamos mapear explícitamente para asegurar que el tipo sea ChatMessage[]
          finalHistoryForLLM = processedClientHistory.map(msg => ({
            role: msg.role, // Esto será 'user' o 'assistant'
            content: msg.content
          })) as ChatMessage[]; // ✅ Aserción para asegurar que finalHistoryForLLM sea ChatMessage[]
          console.log('✅ API: Historial para Sofía enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }
  // Si isTrivialPrompt es true, finalHistoryForLLM seguirá siendo [], lo cual es correcto.


  let systemPrompt = '';

  // Genera el systemPrompt dinámico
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