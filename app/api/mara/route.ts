// app/api/mara/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { askMara } from '@/lib/ai/clients/askMara'; // Importa el cliente askMara
import { detectMaraIntent } from '@/lib/ai/intent/mara';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
import type { AttachedFile } from '@/lib/ai/types'; // Asegúrate de que este tipo esté definido
import type { ActionModalState } from '@/lib/ai/types'; // ⭐ CAMBIO QUIRÚRGICO: Importado para el tipo de retorno ⭐

// Interfaz para mensajes que se resumen (texto plano)
interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Interfaz para el cuerpo de la petición de Mara
interface MaraRequest {
  prompt: string;
  userId: string;
  history: ChatMessage[];
  files?: AttachedFile[];
  isModalConfirmation?: boolean; // ⭐ AÑADIDO: Nuevo flag para confirmación de modal ⭐
  isModalCancelled?: boolean; // ⭐ CAMBIO QUIRÚRGICO: Añadido isModalCancelled ⭐
}

// Interfaz para la configuración del asistente
interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  // ⭐ CAMBIO QUIRÚRGICO: Desestructurar isModalConfirmation y isModalCancelled del cuerpo de la petición ⭐
  const { prompt, userId, history, files, isModalConfirmation, isModalCancelled } = await req.json() as MaraRequest;

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }

  // ⭐ CAMBIO QUIRÚRGICO: Se permite que el prompt esté vacío si es una confirmación O una CANCELACIÓN de modal ⭐
  if (!prompt && (!files || files.length === 0) && !isModalConfirmation && !isModalCancelled) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  // ⭐ CAMBIO QUIRÚRGICO: Ajustar la generación del prompt efectivo para cancelación también ⭐
  const effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : (isModalCancelled ? "Respuesta a una cancelación de usuario." : 'Hola.'));

  // Detecta la intención del usuario (si es relevante para tu lógica interna)
  const intent = detectMaraIntent(effectivePrompt, true);

  // Intenta obtener la configuración del asistente desde la base de datos
  let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
  try {
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', 'mara')
      .single();

    if (error && error.code !== 'PGRST116') { // PGRST116 es "no rows found"
      console.warn(`⚠️ Error fetching assistant_settings for Mara from Supabase:`, error);
    } else if (data) {
      assistantSettings = data;
    }
  } catch (err) {
    console.error('❌ Error general al intentar obtener assistant_settings para Mara:', err);
  }

  // Preprocesar el historial de chat para enviarlo al LLM o resumirlo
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
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Mara...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Mara:', finalHistoryForLLM);
      } else {
          finalHistoryForLLM = processedClientHistory.map(msg => {
              return {
                  role: msg.role as Role,
                  content: msg.content
              }
          }) as ChatMessage[];
          console.log('✅ API: Historial para Mara enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  // Generar el prompt del sistema, posiblemente enriquecido con información del "Brain"
  let systemPrompt = '';
  systemPrompt = await getSystemPromptWithBrain({
    assistantId: 'mara',
    roleDescription: 'a growth-focused AI strategist for ecommerce businesses',
    tone: assistantSettings.tone,
    detailed: assistantSettings.detailed,
    userId,
    prompt: effectivePrompt,
    isFirstMessage: chatHistoryLength === 0,
    chatHistoryLength: chatHistoryLength,
    accountStoreKey: 'blue',
  });

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  // Seleccionar herramientas relevantes para la consulta del usuario
  // Si es una confirmación de modal, no necesitamos seleccionar herramientas de nuevo
  let toolsToSend: Tool[] = [];
  // ⭐ CAMBIO QUIRÚRGICO: Solo selecciona tools si NO es confirmación de modal Y NO es cancelación de modal ⭐
  if (!isModalConfirmation && !isModalCancelled) {
    toolsToSend = await selectRelevantTools(effectivePrompt);
    console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);
    
    // Añadir una instrucción al prompt si no se encontraron herramientas relevantes
    if (toolsToSend.length === 0) {
      console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
      systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica que no posees o no pudiste obtener, explícaselo al usuario de forma clara y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
    }
  } else {
    // ⭐ CAMBIO QUIRÚRGICO: Log para confirmación/cancelación sin selección de herramientas ⭐
    console.log(`ℹ️ Es una ${isModalConfirmation ? 'confirmación' : 'cancelación'} de modal, no se seleccionarán nuevas herramientas para el LLM.`);
  }


  try {
    // ⭐ CAMBIO QUIRÚRGICO: askMara ahora recibe el flag isModalCancelled ⭐
    const responseFromMara = await askMara(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend, isModalConfirmation, isModalCancelled);

    // ⭐ LÓGICA DE MANEJO DE RESPUESTA: Decide si enviar un stream o un JSON de acción. ⭐
    if (typeof responseFromMara === 'object' && responseFromMara !== null && 'type' in responseFromMara && responseFromMara.type === 'modal_action') {
        console.log('✅ API: Recibida una acción de modal desde askMara. Enviando JSON al frontend.');
        // Si askMara devuelve un objeto de acción, lo enviamos directamente como JSON.
        // El frontend interpretará este JSON para mostrar el modal.
        return NextResponse.json(responseFromMara, { status: 200 });
    } else {
        console.log('✅ API: Recibida una respuesta en stream desde askMara. Enviando stream al frontend.');
        return new NextResponse(responseFromMara as ReadableStream, {
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });
    }
  } catch (err) {
    console.error('❌ Mara API error:', err);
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