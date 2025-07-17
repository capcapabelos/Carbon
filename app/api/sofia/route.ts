// app/api/sofia/route.ts
import { NextRequest, NextResponse } from 'next/server';
// import { auth } from '@clerk/nextjs/server'; // Comentado si no lo usas directamente para obtener el userId aquí
import { askSofia } from '@/lib/ai/clients/askSofia'; 
import { detectSofiaIntent } from '@/lib/ai/intent/sofia';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';

// ⭐ NUEVA IMPORTACIÓN: Herramientas relevantes
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
import { Tool } from '@/lib/ai/tools/availableTools'; // Necesario para el tipo Tool

interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface SofiaRequest {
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
  const { prompt, userId, history, files } = await req.json() as SofiaRequest;

  // ⭐ CAMBIO QUIRÚRGICO #1: Validación de userId al inicio
  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }
  // ------------------------------------

  if (!prompt && (!files || files.length === 0)) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  const effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

  // `detectSofiaIntent` está aquí, pero su uso real en el flujo (más allá de definir `intent`)
  // dependerá de cómo `askSofia` lo utiliza internamente.
  const intent = detectSofiaIntent(effectivePrompt, true); 

  let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
  try {
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', 'sofia')
      .single();

    if (error && error.code !== 'PGRST116') {
      console.warn(`⚠️ Error fetching assistant_settings for Sofia from Supabase:`, error);
    } else if (data) {
      assistantSettings = data;
    }
  } catch (err) {
    console.error('❌ Error general al intentar obtener assistant_settings para Sofía:', err);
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
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Sofía...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Sofía:', finalHistoryForLLM);
      } else {
          finalHistoryForLLM = processedClientHistory.map(msg => {
              return {
                  role: msg.role as Role,
                  content: msg.content
              }
          }) as ChatMessage[];
          console.log('✅ API: Historial para Sofía enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'sofia',
      roleDescription: 'an AI marketing assistant for ecommerce stores',
      tone: assistantSettings.tone,
      detailed: assistantSettings.detailed,
      userId,
      prompt: effectivePrompt,
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  let relevantTools: Tool[] = [];
  if (!isTrivialPrompt) {
    // ⭐ CAMBIO CRÍTICO: Seleccionar las herramientas relevantes
    relevantTools = await selectRelevantTools(effectivePrompt);
    console.log('🛠️ Herramientas relevantes seleccionadas para la query:', relevantTools.map(t => t.function.name));
  } else {
    console.log('🔍 Consulta trivial detectada, no se seleccionan herramientas.');
  }

  try {
    // ⭐ CAMBIO QUIRÚRGICO #2: Pasar las herramientas seleccionadas a askSofia
    // NOTA IMPORTANTE: askSofia (en '@/lib/ai/clients/askSofia') debe ser modificado
    // para aceptar este parámetro `tools` y pasarlo a `askCoreAI`.
    const stream = await askSofia(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, relevantTools);

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Sofía API error:', err);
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