// app/api/assistant/tariq/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askTariq } from '@/lib/ai/clients/askTariq';
import { detectTariqIntent } from '@/lib/ai/intent/tariq';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage } from '@/lib/ai/types'; // ✅ Importar ChatMessage

// ✅ ELIMINADO: export const runtime = 'edge'; para evitar el error de 'crypto'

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

  // ✅ PROCESAMIENTO QUIRÚRGICO DEL HISTORIAL:
  // 1. Filtrar solo los roles 'user' y 'assistant'.
  // 2. Mapear para asegurar el tipo literal 'user' | 'assistant'.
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
  let finalHistoryForLLM: ChatMessage[] = []; // Sigue siendo ChatMessage[] para askTariq/askBaseAI
  
  if (!isTrivialPrompt && processedClientHistory.length > 0) {
      if (processedClientHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Tariq...`);
          // summarizeChatHistory espera SummarizeMessage[], y devuelve Message[] (que es compatible con ChatMessage[])
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Tariq:', finalHistoryForLLM);
      } else {
          // Si el historial es corto, lo pasamos tal cual, asegurando el tipo ChatMessage[]
          finalHistoryForLLM = processedClientHistory.map(msg => ({
            role: msg.role,
            content: msg.content
          })) as ChatMessage[];
          console.log('✅ API: Historial para Tariq enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'tariq',
      roleDescription: 'an AI customer support assistant for ecommerce businesses',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt,
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Tariq, an AI customer support assistant for ecommerce businesses. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  try {
    // 💡 CAMBIO CLAVE: askTariq ahora devolverá un ReadableStream directamente.
    const stream = await askTariq(prompt, intent, finalHistoryForLLM, systemPrompt);

    // Devuelve el stream como respuesta.
    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Tariq API error:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}