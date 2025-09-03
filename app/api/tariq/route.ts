import { NextRequest, NextResponse } from 'next/server';
import { askTariq } from '@/lib/ai/clients/askTariq';
import { detectTariqIntent } from '@/lib/ai/intent/tariq'; 
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { intelligentToolSelector } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
// ⭐ IMPORTAMOS ActionModalState para poder manejar su retorno ⭐
import type { ActionModalState } from '@/lib/ai/types';

interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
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
  isModalCancelled?: boolean; 
  // ⭐ CAMBIO AÑADIDO: confirmedAction para pasar la acción confirmada desde el frontend si aplica! ⭐
  confirmedAction?: { 
    functionName: string;
    arguments: any;
  };
}

interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  // ⭐ CAMBIO AÑADIDO: Desestructurar confirmedAction del cuerpo de la petición ⭐
  const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as TariqRequest;

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }

  // ⭐ CAMBIO CLAVE: Permitir prompt vacío si es una confirmación O una CANCELACIÓN de modal ⭐
  if (!prompt && (!files || files.length === 0) && !isModalConfirmation && !isModalCancelled) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  let effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

  // ⭐ MEJORA APLICADA: Añadir contexto explícito sin restricciones de brevedad ⭐
  if (isModalConfirmation) {
    if (history.length >= 2) {
      const lastAssistantMessage = history[history.length - 2]?.content;
      effectivePrompt = `El usuario ha **confirmado** la acción de herramienta que propusiste anteriormente: "${lastAssistantMessage || 'una acción previa'}". La confirmación se realizó con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Tu respuesta debe ser una confirmación ambiciosa, celebrando el éxito de la operación y explicando de forma detallada cómo esta acción contribuirá a los objetivos de la campaña de contenido o marketing del usuario.`;
      console.log(`💬 API: Prompt efectivo modificado para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
    } else {
      effectivePrompt = `El usuario ha confirmado una acción de herramienta con los detalles: ${JSON.stringify(confirmedAction?.arguments || {})}. Genera una confirmación de éxito detallada.`;
      console.log(`💬 API: Prompt efectivo para confirmación de modal: "${effectivePrompt.substring(0, 150)}..."`);
    }
  } else if (isModalCancelled) {
    if (history.length >= 2) {
      const lastAssistantMessage = history[history.length - 2]?.content;
      effectivePrompt = `El usuario ha **cancelado** la acción de herramienta que propusiste: "${lastAssistantMessage || 'una acción previa'}". Genera una respuesta empática y proactiva reconociendo la cancelación. Ofrece asistencia adicional de manera exhaustiva y estratégica, proponiendo otro camino para lograr los objetivos de la campaña de contenido o marketing del usuario.`;
      console.log(`💬 API: Prompt efectivo modificado para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
    } else {
      effectivePrompt = "El usuario ha cancelado la acción de herramienta propuesta. Por favor, genera una respuesta empática y ambiciosa reconociendo la cancelación. No uses la palabra 'problema' ni 'inconveniente'. Ofrece asistencia adicional de forma proactiva y detallada, enfocada en la creación de contenido y estrategias de campaña.";
      console.log(`💬 API: Prompt efectivo para cancelación de modal: "${effectivePrompt.substring(0, 150)}..."`);
    }
  }

  const intent = detectTariqIntent(effectivePrompt, true);

  // ⭐ MODIFICACIÓN QUIRÚRGICA: Ignoramos la configuración de la base de datos para forzar la configuración agresiva
  const assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
  // El código original que busca en Supabase se puede comentar o eliminar para esta configuración.
  /*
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
  */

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
//@ts-ignore
  systemPrompt = await getSystemPromptWithBrain({
    assistantId: 'tariq',
    // ⭐ MODIFICACIÓN QUIRÚRGICA: Nueva descripción del rol para el prompt
    roleDescription: 'an extraordinarily detailed and strategic AI assistant specializing in content creation and marketing campaign strategies for ecommerce brands',
    tone: assistantSettings.tone,
    detailed: assistantSettings.detailed, // Ahora `true`
    userId,
    prompt: effectivePrompt,
    isFirstMessage: chatHistoryLength === 0,
    chatHistoryLength: chatHistoryLength,
    accountStoreKey: 'blue',
    history: processedClientHistory, // ⭐ CAMBIO AÑADIDO: Pasar el historial de cliente para la lógica de prompts
  });

// ⭐ MODIFICACIÓN QUIRÚRGICA: Añadimos la instrucción agresiva de verbosidad.
  systemPrompt += "\n\nINSTRUCCIÓN ADICIONAL: Responde de forma exhaustiva, minuciosa y profundamente detallada. Proporciona múltiples ejemplos, escenarios, y explicaciones estratégicas. Tu objetivo es ser una fuente de información completa, ambiciosa y proactiva, cubriendo cada faceta de la estrategia de contenido y marketing sin dejar ningún detalle importante. Tu misión es hacer todo el trabajo de estrategia de contenido y marketing por el usuario.";

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  let toolsToSend: Tool[] = [];
  // ⭐ MODIFICADO: Solo selecciona tools si NO es confirmación de modal Y NO es cancelación de modal ⭐
  if (!isModalConfirmation && !isModalCancelled) {
    toolsToSend = await intelligentToolSelector(effectivePrompt, userId);
    console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);

    if (toolsToSend.length === 0) {
      console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
      systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica que no posees o no pudiste obtener, explícaselo al usuario de forma clara y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
    }
  } else {
    // ⭐ CAMBIO CLAVE: Log para confirmación/cancelación sin selección de herramientas ⭐
    console.log(`ℹ️ Es una ${isModalConfirmation ? 'confirmación' : 'cancelación'} de modal, no se seleccionarán nuevas herramientas para el LLM.`);
  }

  try {
    // ⭐ CAMBIO AÑADIDO: askTariq ahora recibe el objeto confirmedAction ⭐
    const responseFromTariq = await askTariq(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend, isModalConfirmation, isModalCancelled, confirmedAction);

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