// app/api/sofia/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { askSofia } from '@/lib/ai/clients/askSofia';
import { detectSofiaIntent } from '@/lib/ai/intent/sofia'; // Asegúrate de que esta ruta sea correcta
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
// ⭐ IMPORTAMOS ActionModalState, SummarizeMessage, ChatMessage, ContentPart, Role desde types.ts ⭐
import type { ChatMessage, ContentPart, Role, ActionModalState, SummarizeMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';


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

// ⭐ MODIFICADO: Interfaz para la petición de Sofía (añade confirmedAction) ⭐
interface SofiaRequest {
  prompt: string | ContentPart[]; // El prompt puede ser texto o multimodal
  userId: string;
  history: ChatMessage[];
  files?: {
    base64: string;
    name: string;
    type: string;
  }[];
  isModalConfirmation?: boolean; // Flag para confirmación de modal
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; }; // Argumentos confirmados/modificados desde el modal
}

interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  // ⭐ MODIFICADO: Desestructurar isModalConfirmation y confirmedAction del cuerpo de la petición ⭐
  const { prompt, userId, history, files, isModalConfirmation, confirmedAction } = await req.json() as SofiaRequest;

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }

  // Se permite que el prompt esté vacío si es una confirmación de modal o si hay archivos
  // El `prompt` aquí puede ser un `string` o un `ContentPart[]`
  let effectivePromptForIntent: string;
  if (Array.isArray(prompt)) {
    effectivePromptForIntent = prompt.filter(part => part.type === 'text')
                                     .map(part => (part as { text: string }).text)
                                     .join(' ')
                                     .trim();
  } else {
    effectivePromptForIntent = prompt.trim();
  }

  // Si el prompt textual está vacío pero hay archivos, genera un prompt por defecto
  if (!effectivePromptForIntent && (!files || files.length === 0) && !isModalConfirmation) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }
  
  // Si no hay prompt textual pero hay archivos, genera un prompt por defecto para que el LLM sepa que debe analizarlos.
  const finalEffectivePrompt = effectivePromptForIntent || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');


  // La detección de intención debería usar el texto puro, no el Base64
  const intent = detectSofiaIntent(finalEffectivePrompt, true);

  let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
  try {
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', 'sofia') // ID del asistente "sofia"
      .single();

    if (error && error.code !== 'PGRST116') {
      console.warn(`⚠️ Error fetching assistant_settings for Sofia from Supabase:`, error);
    } else if (data) {
      assistantSettings = data;
    }
  } catch (err) {
    console.error('❌ Error general al intentar obtener assistant_settings para Sofía:', err);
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

  // ⭐ MODIFICADO: Pasar `prompt` original a `getSystemPromptWithBrain` ya que ahora maneja ContentPart[] ⭐
  systemPrompt = await getSystemPromptWithBrain({
    assistantId: 'sofia', // ID del asistente "sofia"
    roleDescription: 'an AI marketing assistant for ecommerce stores',
    tone: assistantSettings.tone,
    detailed: assistantSettings.detailed,
    userId,
    prompt: prompt, // Pasa el prompt original (que puede ser string o ContentPart[])
    isFirstMessage: chatHistoryLength === 0,
    chatHistoryLength: chatHistoryLength,
    accountStoreKey: 'blue',
  });

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  let toolsToSend: Tool[] = [];
  // ⭐ MODIFICADO: Solo selecciona tools si NO es confirmación de modal ⭐
  if (!isModalConfirmation) { 
    // `selectRelevantTools` también debe usar solo texto para los embeddings
    toolsToSend = await selectRelevantTools(finalEffectivePrompt); // Usa el prompt ya filtrado para la intención
    console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
    
    if (toolsToSend.length === 0) {
      console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
      systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica que no posees o no pudiste obtener, explícaselo al usuario de forma clara y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
    }
  } else {
      console.log("ℹ️ Es una confirmación de modal, no se seleccionarán nuevas herramientas para el LLM.");
  }

  try {
    // ⭐ MODIFICADO: askSofia ahora puede devolver un ReadableStream O un objeto JSON de ActionModalState ⭐
    // ⭐ PASA confirmedAction al askSofia ⭐
    const responseFromSofia = await askSofia(finalEffectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend, isModalConfirmation, confirmedAction);

    // ⭐ NUEVA LÓGICA DE MANEJO DE RESPUESTA: Decide si enviar un stream o un JSON de acción. ⭐
    if (typeof responseFromSofia === 'object' && responseFromSofia !== null && 'type' in responseFromSofia && responseFromSofia.type === 'modal_action') {
        console.log('✅ API: Recibida una acción de modal desde askSofia. Enviando JSON al frontend.');
        return NextResponse.json(responseFromSofia, { status: 200 });
    } else {
        console.log('✅ API: Recibida una respuesta en stream desde askSofia. Enviando stream al frontend.');
        return new NextResponse(responseFromSofia as ReadableStream, { // 'as ReadableStream' para tipado
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });
    }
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