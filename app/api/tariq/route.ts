// app/api/tariq/route.ts
import { NextRequest, NextResponse } from 'next/server';
// import { auth } from '@clerk/nextjs/server'; // Comentado si no lo usas directamente para obtener el userId aquí
import { askTariq } from '@/lib/ai/clients/askTariq';
import { detectTariqIntent } from '@/lib/ai/intent/tariq'; // Asumo que tienes este import
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';

interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface TariqRequest {
  prompt: string;
  userId: string; // ✅ Asegurado que userId se recibe aquí
  history: ChatMessage[];
  files?: {
    base64: string;
    name: string;
    type: string;
  }[];
}

interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  const { prompt, userId, history, files } = await req.json() as TariqRequest;

  // ⭐ CAMBIO QUIRÚRGICO #1: Validación de userId al inicio
  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }
  // ------------------------------------

  if (!prompt && (!files || files.length === 0)) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  const effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

  const intent = detectTariqIntent(effectivePrompt, true);

  let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
  try {
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', 'tariq')
      .single();

    if (error && error.code !== 'PGRST116') {
      console.warn(`⚠️ Error fetching assistant_settings for Tariq from Supabase:`, error);
    } else if (data) {
      assistantSettings = data;
    }
  } catch (err) {
    console.error('❌ Error general al intentar obtener assistant_settings para Tariq:', err);
  }

  const isTrivialPrompt = (!files || files.length === 0) && /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(effectivePrompt.trim());

  const processedClientHistory: SummarizeMessage[] = history
    ? history
        .filter((msg: ChatMessage) => msg.role === 'user' || msg.role === 'assistant')
        .map((msg: ChatMessage) => {
          let textContent: string;
          if (Array.isArray(msg.content)) {
            const textPart = msg.content.find((part): part is { type: 'text', text: string } => part.type === 'text');
            textContent = textPart ? textPart.text : '';
          } else {
            textContent = msg.content;
          }
          return {
            role: msg.role === 'user' ? 'user' : 'assistant',
            content: textContent,
          };
        })
    : [];

  const userMessagesInHistory = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;

  let finalHistoryForLLM: ChatMessage[] = [];

  if (!isTrivialPrompt && processedClientHistory.length > 0) {
      if (processedClientHistory.length > 2) {
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Tariq...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Tariq:', finalHistoryForLLM);
      } else {
          finalHistoryForLLM = processedClientHistory.map(msg => {
              return {
                  role: msg.role as Role,
                  content: msg.content
              }
          }) as ChatMessage[];
          console.log('✅ API: Historial para Tariq enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'tariq',
      roleDescription: 'an expert content creator and campaign strategist for ecommerce brands', // Corregí el roleDescription si Tariq es creador de contenido, no soporte
      tone: assistantSettings.tone,
      detailed: assistantSettings.detailed,
      userId,
      prompt: effectivePrompt,
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Tariq, an expert content creator and campaign strategist for ecommerce brands. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  try {
    // ⭐ CAMBIO QUIRÚRGICO #2: Pasar userId a askTariq
    const stream = await askTariq(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files);

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Tariq API error:', err);
    const errorStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`Lo siento, ocurrió un error al procesar tu solicitud: ${err instanceof Error ? err.message : String(err)}`));
        controller.close();
      }
    });
    return new NextResponse(errorStream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
      status: 500
    });
  }
}