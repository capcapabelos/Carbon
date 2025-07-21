// app/api/tariq/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { askTariq } from '@/lib/ai/clients/askTariq';
import { detectTariqIntent } from '@/lib/ai/intent/tariq';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
// ⭐ Importar SummarizeMessage desde los tipos compartidos ⭐
import type { ChatMessage, ContentPart, Role, ActionModalState, SummarizeMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';


// ⭐ Elimina esta sección si existe aquí, ya que ahora la importamos: ⭐
// interface SummarizeMessage {
//   role: 'user' | 'assistant';
//   content: string;
// }


interface ModifiedToolArgs {
  summary?: string;
  start_time?: string;
  end_time?: string;
  description?: string;
  location?: string;
  attendees?: string[];
  to?: string | string[];
  subject?: string;
  body?: string;
  cc?: string | string[];
  bcc?: string | string[];
  attachments?: Array<{ filename: string; content: string }>;
  name?: string;
  price?: number;
  productId?: string;
  newStock?: number;
  newPrice?: number;
  file_id?: string;
  recipient_email?: string;
  role?: string;
  folder_name?: string;
  parent_folder_id?: string;
  page_id?: string;
  new_content?: string;
  properties_to_update?: any;
}

interface TariqRequest {
  prompt: string;
  userId: string;
  history: ChatMessage[];
  files?: {
    base64: string;
    name: string;
    type: string;
  }[];
  isModalConfirmation?: boolean;
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs; };
}

interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  const { prompt, userId, history, files, isModalConfirmation, confirmedAction } = await req.json() as TariqRequest;

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }

  if (!prompt && (!files || files.length === 0) && !isModalConfirmation) {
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

  // Ahora `SummarizeMessage` está disponible a través de la importación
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

  if (processedClientHistory.length > 0) {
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

  systemPrompt = await getSystemPromptWithBrain({
    assistantId: 'tariq',
    roleDescription: 'an expert content creator and campaign strategist for ecommerce brands',
    tone: assistantSettings.tone,
    detailed: assistantSettings.detailed,
    userId,
    prompt: effectivePrompt,
    isFirstMessage: chatHistoryLength === 0,
    chatHistoryLength: chatHistoryLength,
    accountStoreKey: 'blue',
  });

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  let toolsToSend: Tool[] = [];
  if (!isModalConfirmation) {
    toolsToSend = await selectRelevantTools(effectivePrompt);
    console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);

    if (toolsToSend.length === 0) {
      console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
      systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica que no posees o no pudiste obtener, explícaselo al usuario de forma clara y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
    }
  } else {
    console.log("ℹ️ Es una confirmación de modal, no se seleccionarán nuevas herramientas para el LLM.");
  }

  try {
    const responseFromTariq = await askTariq(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend, isModalConfirmation, confirmedAction);

    if (typeof responseFromTariq === 'object' && responseFromTariq !== null && 'type' in responseFromTariq && responseFromTariq.type === 'modal_action') {
        console.log('✅ API: Recibida una acción de modal desde askTariq. Enviando JSON al frontend.');
        return NextResponse.json(responseFromTariq, { status: 200 });
    } else {
        console.log('✅ API: Recibida una respuesta en stream desde askTariq. Enviando stream al frontend.');
        return new NextResponse(responseFromTariq as ReadableStream, {
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });
    }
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