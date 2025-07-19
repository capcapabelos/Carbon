// app/api/echo/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { askEcho } from '@/lib/ai/clients/askEcho';
import { detectEchoIntent } from '@/lib/ai/intent/echo';
import supabaseAdmin from '@/lib/db/client';

import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import { selectRelevantTools } from '@/lib/ai/tools/selectRelevantTools';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';

interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface EchoRequest {
  prompt: string;
  userId: string;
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
  const { prompt, userId, history, files } = await req.json() as EchoRequest;

  if (!userId) {
    return NextResponse.json({ error: 'User ID is missing. Authentication required.' }, { status: 401 });
  }

  if (!prompt && (!files || files.length === 0)) {
    return NextResponse.json({ error: 'Missing prompt or files' }, { status: 400 });
  }

  const effectivePrompt = prompt || (files && files.length > 0 ? `Analiza los ${files.length} adjuntos.` : 'Hola.');

  const intent = detectEchoIntent(effectivePrompt, true);

  let assistantSettings: AssistantSettings = { tone: 'friendly', detailed: true };
  try {
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', 'echo')
      .single();

    if (error && error.code !== 'PGRST116') {
      console.warn(`⚠️ Error fetching assistant_settings for Echo from Supabase:`, error);
    } else if (data) {
      assistantSettings = data;
    }
  } catch (err) {
    console.error('❌ Error general al intentar obtener assistant_settings para Echo:', err);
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
          console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Echo...`);
          finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
          console.log('✅ API: Historial FINAL "papilla" para Echo:', finalHistoryForLLM);
      } else {
          finalHistoryForLLM = processedClientHistory.map(msg => {
              return {
                  role: msg.role as Role,
                  content: msg.content
              }
          }) as ChatMessage[];
          console.log('✅ API: Historial para Echo enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
      }
  }

  let systemPrompt = '';

  systemPrompt = await getSystemPromptWithBrain({
    assistantId: 'echo',
    roleDescription: 'a specialized AI assistant for customer communication and automation in ecommerce stores',
    tone: assistantSettings.tone,
    detailed: assistantSettings.detailed,
    userId,
    prompt: effectivePrompt,
    isFirstMessage: chatHistoryLength === 0,
    chatHistoryLength: chatHistoryLength,
    accountStoreKey: 'blue',
  });

  // ⭐⭐⭐ INICIO DEL CAMBIO CLAVE: Inyectar instrucciones sobre archivos adjuntos ⭐⭐⭐
  if (files && files.length > 0) {
      const fileDescriptions = files.map(file => {
          return `"${file.name}" (tipo: ${file.type})`;
      }).join(', ');
      systemPrompt += `\n\nINSTRUCCIONES CLAVE SOBRE ARCHIVOS: El usuario ha proporcionado los siguientes archivos adjuntos: ${fileDescriptions}. Si el usuario te pide realizar una acción con estos archivos que requiera su contenido (ej. subir a Drive), **TIENES DISPONIBLE el contenido en Base64 de estos archivos**. Al llamar a la herramienta pertinente (ej. 'uploadGoogleDriveFile'), debes usar el 'filename', 'mime_type' y, crucialmente, el **'content_base64' REAL del archivo adjunto correspondiente**. NO uses placeholders como '<contenido en Base64 de la imagen>'; usa los datos reales que se te han proporcionado implícitamente a través de los adjuntos.`;
  }
  // ⭐⭐⭐ FIN DEL CAMBIO CLAVE ⭐⭐⭐

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  let toolsToSend: Tool[] = [];
  toolsToSend = await selectRelevantTools(effectivePrompt);
  console.log(`⚙️ Se han seleccionado ${toolsToSend.length} herramientas relevantes para el LLM principal.`);

  // ⭐⭐⭐ CAMBIO QUIRÚRGICO 1: Instrucciones para el LLM si no se seleccionan herramientas ⭐⭐⭐
  if (toolsToSend.length === 0) {
    console.warn("⚠️ No se seleccionaron herramientas relevantes. El LLM principal responderá sin herramientas.");
    systemPrompt += `\n\nINSTRUCCIONES CLAVE: No se encontró ninguna herramienta relevante para la solicitud del usuario. Por favor, responde con honestidad sobre tus capacidades actuales. Si la acción solicitada requiere una herramienta o información específica (como el ID de un correo, un destinatario, etc.) que no posees o no pudiste obtener, explícaselo al usuario de forma clara y ofrece alternativas o pídeles la información necesaria. Evita afirmar que has realizado una acción si no se ha ejecutado una herramienta.`;
  }
  // ⭐⭐⭐ FIN CAMBIO QUIRÚRGICO 1 ⭐⭐⭐

  // ⭐⭐⭐ CAMBIO QUIRÚRGICO 2: Inyectar resultados de herramientas previas en el historial (Explicación y placeholder) ⭐⭐⭐
  // IMPORTANTE: Los logs que me proporcionaste anteriormente ("➡️ Intentando ejecutar la función: ..." y "✅ Respuesta de la API interna...")
  // sugieren que la ejecución de las herramientas y la adición de sus resultados al historial
  // ya está ocurriendo en algún lugar de tu flujo (posiblemente dentro de 'askEcho' o en una capa previa).
  //
  // Para que el LLM pueda "ver" el ID del correo listado por 'listGmailEmails' y usarlo para 'replyToGmailEmail',
  // el *resultado exitoso* de la llamada a 'listGmailEmails' (que incluye el 'id' del correo)
  // DEBE ser procesado y añadido al 'finalHistoryForLLM' como un mensaje de rol 'tool'
  // ANTES de que 'askEcho' sea llamado con la *siguiente* consulta del usuario (ej: "respóndele...").
  //
  // Un ejemplo conceptual de cómo el resultado de una herramienta podría ser inyectado:
  //
  // if (toolExecutionWasSuccessful && toolExecutionResult.toolName === 'listGmailEmails') {
  //   const listedEmails = toolExecutionResult.data.emails; // O como se estructure tu 'data'
  //   if (listedEmails && listedEmails.length > 0) {
  //     finalHistoryForLLM.push({
  //       role: 'tool',
  //       content: `La herramienta 'listGmailEmails' listó los siguientes correos: ${JSON.stringify(listedEmails.map(e => ({ id: e.id, subject: e.subject, from: e.from })))}`
  //     });
  //   }
  // }
  //
  // Asegúrate de que los resultados de las herramientas se propaguen al 'finalHistoryForLLM'
  // en la parte de tu código que maneja la ejecución de la herramienta,
  // antes de que se genere la próxima respuesta del LLM.
  // ⭐⭐⭐ FIN CAMBIO QUIRÚRGICO 2 ⭐⭐⭐

  try {
    const stream = await askEcho(effectivePrompt, intent, userId, finalHistoryForLLM, systemPrompt, files, toolsToSend);

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err) {
    console.error('❌ Echo API error:', err);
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