// app/api/assistant/mara/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askMara } from '@/lib/ai/clients/askMara';
import { detectMaraIntent } from '@/lib/ai/intent/mara';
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

  const intent = detectMaraIntent(prompt, true);

  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'mara'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Mara:', err);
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
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Mara...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Mara:', finalHistoryForLLM);
      } else {
          finalHistoryForLLM = processedClientHistory.map(msg => ({
            role: msg.role,
            content: msg.content
          })) as ChatMessage[];
          console.log('✅ API: Historial para Mara enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'mara',
      roleDescription: 'an AI copywriter for ecommerce stores',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt,
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Mara, an AI copywriter for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  try {
    // 💡 CAMBIO CLAVE: askMara ahora devolverá un ReadableStream directamente.
    const stream = await askMara(prompt, intent, finalHistoryForLLM, systemPrompt);
    
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Mara API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}