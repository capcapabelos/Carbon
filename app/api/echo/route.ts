// app/api/assistant/echo/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askEcho } from '@/lib/ai/clients/askEcho';
import { detectEchoIntent } from '@/lib/ai/intent/echo';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage } from '@/lib/ai/types'; // ✅ Importar ChatMessage

// Definimos un tipo local para asegurar que los mensajes que se pasan a summarizeChatHistory
// solo tengan roles 'user' o 'assistant', como lo espera esa función.
interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

export async function POST(req: NextRequest) {
  const { prompt, userId, history } = await req.json();

  if (!prompt) {
    return NextResponse.json({ error: 'Missing prompt' }, { status: 400 });
  }

  const intent = detectEchoIntent(prompt, true);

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

  const isTrivialPrompt = /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(prompt.trim());

  // ✅ PROCESAMIENTO QUIRÚRGICO DEL HISTORIAL:
  const processedClientHistory: SummarizeMessage[] = history
    ? history
        .filter((msg: { role: string; content: string }) => msg.role === 'user' || msg.role === 'assistant')
        .map((msg: { role: string; content: string }) => ({
          role: msg.role === 'user' ? 'user' : 'assistant',
          content: msg.content,
        }))
    : [];

  const userMessagesInHistory = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;
  // --------------------------------------------------------

  // ✅ LÓGICA DE RESUMEN "PAPILLA":
  let finalHistoryForLLM: ChatMessage[] = [];
  
  if (!isTrivialPrompt && processedClientHistory.length > 0) {
      if (processedClientHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Echo...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Echo:', finalHistoryForLLM);
      } else {
          finalHistoryForLLM = processedClientHistory.map(msg => ({
            role: msg.role,
            content: msg.content
          })) as ChatMessage[];
          console.log('✅ API: Historial para Echo enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'echo',
      roleDescription: 'a data analyst AI assistant for ecommerce stores',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt,
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Echo, a data analyst AI assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  try {
    // 💡 CAMBIO CLAVE: askEcho ahora devolverá un ReadableStream directamente.
    const stream = await askEcho(prompt, intent, finalHistoryForLLM, systemPrompt);
    
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Echo API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}