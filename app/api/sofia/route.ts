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
interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

// ⭐ NUEVA INTERFAZ PARA EL BODY DE LA SOLICITUD CON ARCHIVO
interface SofiaRequest {
  prompt: string;
  userId: string;
  history: ChatMessage[]; // Mantenemos ChatMessage para el historial general
  file?: { // Opcional, si se adjunta un archivo
    base64: string;
    name: string;
    type: string;
  };
}

export async function POST(req: NextRequest) {
  const { prompt, userId, history, file } = await req.json() as SofiaRequest; // ⭐ Casteamos el body con la nueva interfaz

  if (!prompt && !file) { // ⭐ Validamos que haya prompt O archivo
    return NextResponse.json({ error: 'Missing prompt or file' }, { status: 400 });
  }

  // Si hay un archivo y no hay prompt, podemos crear un prompt por defecto
  const effectivePrompt = prompt || (file ? `Analiza este ${file.type.split('/')[0]} adjunto llamado "${file.name}".` : 'Hola.');

  const intent = detectSofiaIntent(effectivePrompt, true);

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

  // 🔍 Detectar si el mensaje es trivial (ahora solo si no hay archivo adjunto)
  const isTrivialPrompt = !file && /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(effectivePrompt.trim());

  // ✅ CLAVE: Procesar el historial recibido del cliente y asegurar los tipos.
  // Filtramos y TRASFORMAMOS el historial para que coincida con el tipo esperado por summarizeChatHistory.
  const processedClientHistory: SummarizeMessage[] = history
    ? history
        .filter((msg: ChatMessage) => msg.role === 'user' || msg.role === 'assistant')
        .map((msg: ChatMessage) => ({
          role: msg.role === 'user' ? 'user' : 'assistant',
          content: msg.content,
        }))
    : [];

  const userMessagesInHistory = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;
  // --------------------------------------------------------

  // ✅ NUEVA LÓGICA DE RESUMEN "PAPILLA" EN EL BACKEND:
  let finalHistoryForLLM: ChatMessage[] = [];

  // Si no es un prompt trivial Y hay historial para resumir
  if (!isTrivialPrompt && processedClientHistory.length > 0) {
      // Si el historial tiene más de 2 mensajes (U, A, U), ya lo consideramos apto para "papilla"
      if (processedClientHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Sofía...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Sofía:', finalHistoryForLLM);
      } else {
          // Si el historial es 1 o 2 mensajes (ej. [U1] o [U1, A1]), se pasa tal cual.
          finalHistoryForLLM = processedClientHistory.map(msg => ({
            role: msg.role,
            content: msg.content
          })) as ChatMessage[];
          console.log('✅ API: Historial para Sofía enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  // Genera el systemPrompt dinámico
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'sofia',
      roleDescription: 'an AI marketing assistant for ecommerce stores',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt: effectivePrompt, // ⭐ Usamos effectivePrompt para el systemPrompt
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  try {
    // ⭐ CAMBIO CLAVE: Pasamos el objeto 'file' a askSofia
    const stream = await askSofia(effectivePrompt, intent, finalHistoryForLLM, systemPrompt, file);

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