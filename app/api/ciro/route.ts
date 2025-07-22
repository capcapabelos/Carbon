// app/api/ciro/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { askCiro } from '@/lib/ai/clients/askCiro'; // Importa el ask de Ciro
import { detectCiroIntent } from '@/lib/ai/intent/ciro'; // Asumo que tienes este import
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';
// ⭐ IMPORTAMOS ActionModalState para poder manejar su retorno ⭐
import type { ActionModalState } from '@/lib/ai/types'; 


interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface CiroRequest {
  prompt: string;
  userId: string;
  history: ChatMessage[];
  files?: {
    base64: string;
    name: string;
    type: string;
  }[];
  isModalConfirmation?: boolean; // ⭐ AÑADIDO: Nuevo flag para confirmación de modal ⭐
  isModalCancelled?: boolean; // ⭐ CAMBIO QUIRÚRGICO: Añadido isModalCancelled ⭐
  confirmedAction?: { // ⭐ AÑADIDO: Para pasar la acción confirmada desde el frontend si aplica ⭐
    functionName: string;
    arguments: any;
  };
}

interface AssistantSettings {
  tone: 'friendly' | 'professional' | 'playful' | 'direct';
  detailed: boolean;
}

export async function POST(req: NextRequest) {
  // ⭐ CAMBIO QUIRÚRGICO: Desestructurar isModalConfirmation, isModalCancelled y confirmedAction del cuerpo de la petición ⭐
  const { prompt, userId, history, files, isModalConfirmation, isModalCancelled, confirmedAction } = await req.json() as CiroRequest;

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }

  // ⭐ CAMBIO QUIRÚRGICO: Se permite que el prompt esté vacío si es una confirmación O una CANCELACIÓN de modal ⭐
  if (!prompt && (!files || files.length === 0) && !isModalConfirmation && !isModalCancelled) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  // ⭐ CAMBIO QUIRÚRGICO: Ajustar la generación del prompt efectivo para cancelación también ⭐
  const effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : (isModalCancelled ? "Respuesta a una cancelación de usuario." : 'Hola.'));

  const intent = detectCiroIntent(effectivePrompt, true);

  let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
  try {
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', 'ciro')
      .single();

    if (error && error.code !== 'PGRST116') {
      console.warn(`⚠️ Error fetching assistant_settings for Ciro from Supabase:`, error);
    } else if (data) {
      assistantSettings = data;
    }
  } catch (err) {
    console.error('❌ Error general al intentar obtener assistant_settings para Ciro:', err);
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
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Ciro...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Ciro:', finalHistoryForLLM);
      } else {
          finalHistoryForLLM = processedClientHistory.map(msg => {
              return {
                  role: msg.role as Role,
                  content: msg.content
              }
          }) as ChatMessage[];
          console.log('✅ API: Historial para Ciro enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  systemPrompt = await getSystemPromptWithBrain({
    assistantId: 'ciro',
    roleDescription: 'an expert ecommerce data advisor',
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
    // ⭐ CAMBIO IMPLEMENTADO: askCiro ahora recibe el flag isModalCancelled y confirmedAction ⭐
    const responseFromCiro = await askCiro(
      effectivePrompt,
      intent,
      userId,
      finalHistoryForLLM,
      systemPrompt,
      files,
      toolsToSend,
      isModalConfirmation,
      isModalCancelled,
      confirmedAction // Pasar la acción confirmada
    );

    // ⭐ LÓGICA DE MANEJO DE RESPUESTA: Decide si enviar un stream o un JSON de acción. ⭐
    if (typeof responseFromCiro === 'object' && responseFromCiro !== null && 'type' in responseFromCiro && responseFromCiro.type === 'modal_action') {
        console.log('✅ API: Recibida una acción de modal desde askCiro. Enviando JSON al frontend.');
        return NextResponse.json(responseFromCiro, { status: 200 });
    } else {
        console.log('✅ API: Recibida una respuesta en stream desde askCiro. Enviando stream al frontend.');
        return new NextResponse(responseFromCiro as ReadableStream, { // 'as ReadableStream' para tipado
            headers: {
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });
    }
  } catch (err) {
    console.error('❌ Ciro API error:', err);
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