// app/api/tariq/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { askTariq } from '@/lib/ai/clients/askTariq';
import { detectTariqIntent } from '@/lib/ai/intent/tariq'; // Asumo que tienes este import
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
// ⭐ IMPORTAMOS ActionModalState para poder manejar su retorno ⭐
import type { ActionModalState } from '@/lib/ai/types';

// Interfaz para los argumentos modificados que vienen del frontend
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
  // Añade aquí todas las propiedades que puedan ser modificadas en CUALQUIER modal.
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
  isModalConfirmation?: boolean; // ⭐ AÑADIDO: Nuevo flag para confirmación de modal ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs; }; // ⭐ NUEVO: Para enviar argumentos modificados desde el modal ⭐
}

interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  // ⭐ MODIFICADO: Desestructurar isModalConfirmation y confirmedAction del cuerpo de la petición ⭐
  const { prompt, userId, history, files, isModalConfirmation, confirmedAction } = await req.json() as TariqRequest;

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }

  // Se permite que el prompt esté vacío si es una confirmación de modal,
  // ya que el prompt real es "interno" generado por handleModalCloseAndAssistantResponse
  if (!prompt && (!files || files.length === 0) && !isModalConfirmation) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  // Si no hay prompt, pero hay archivos, se genera un prompt por defecto para que el LLM sepa que debe analizarlos.
  // Si es una confirmación de modal, el prompt ya viene generado desde el frontend.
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
  // ⭐ MODIFICADO: Solo selecciona tools si NO es confirmación de modal.
  // Si es una confirmación de modal, no queremos que el LLM proponga nuevas herramientas.
  // La herramienta ya viene definida en `confirmedAction`.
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
    // ⭐ MODIFICADO: askTariq ahora puede devolver un ReadableStream O un objeto JSON de ActionModalState ⭐
    const responseFromTariq = await askTariq(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend, isModalConfirmation, confirmedAction);

    // ⭐ NUEVA LÓGICA DE MANEJO DE RESPUESTA: Decide si enviar un stream o un JSON de acción. ⭐
    if (typeof responseFromTariq === 'object' && responseFromTariq !== null && 'type' in responseFromTariq && responseFromTariq.type === 'modal_action') {
        console.log('✅ API: Recibida una acción de modal desde askTariq. Enviando JSON al frontend.');
        // Si askTariq devuelve un objeto de acción, lo enviamos directamente como JSON.
        // El frontend interpretará este JSON para mostrar el modal.
        return NextResponse.json(responseFromTariq, { status: 200 });
    } else {
        // Si askTariq devuelve un ReadableStream (que es el caso para respuestas de texto normales
        // o cuando una herramienta no requiere modal o falló la validación inicial),
        // lo enviamos como un stream de texto plano.
        console.log('✅ API: Recibida una respuesta en stream desde askTariq. Enviando stream al frontend.');
        return new NextResponse(responseFromTariq as ReadableStream, { // 'as ReadableStream' para tipado
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });
    }
  } catch (err) {
    console.error('❌ Tariq API error:', err);
    // En caso de error, siempre devuelve un stream de error para que el frontend pueda mostrarlo.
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