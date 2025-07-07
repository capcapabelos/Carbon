// app/api/assistant/mara/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { askMara } from '@/lib/ai/clients/askMara';
import { detectMaraIntent } from '@/lib/ai/intent/mara';
import { sql } from '@vercel/postgres';
import { getSystemPromptWithBrain } from '@/lib/brain/getSystemPromptWithBrain';
import { summarizeChatHistory } from '@/lib/ai/utils/summarizeChatHistory';
import type { ChatMessage, ContentPart, Role } from '@/lib/ai/types';
// ⭐ IMPORTAMOS EL SERVICIO DE CALENDAR
import { createCalendarEvent, CreateCalendarEventParams } from '@/lib/integrations/googleCalendarService';
// ⭐ IMPORTAMOS EL TIPO DE TOOL_CALLS
import type { ChatCompletionMessageToolCall } from 'openai/resources/chat/completions'; 

interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface MaraRequest {
  prompt: string;
  userId: string;
  history: ChatMessage[];
  file?: {
    base64: string;
    name: string;
    type: string;
  };
}

export async function POST(req: NextRequest) {
  const { prompt, userId, history, file } = await req.json() as MaraRequest;

  if (!prompt && !file) {
    return NextResponse.json({ error: 'Missing prompt or file' }, { status: 400 });
  }

  const effectivePrompt = prompt || (file ? `Analiza este ${file.type.split('/')[0]} adjunto llamado "${file.name}".` : 'Hola.');
  const intent = detectMaraIntent(effectivePrompt, true);

  let tone = 'friendly';
  let detailed = true;

  try {
    const { rows } = await sql`
      SELECT tone, detailed
      FROM assistant_settings
      WHERE user_id = ${userId} AND assistant_id = 'mara'
      LIMIT 1
    `;
    if (rows.length > 0) {
      tone = rows[0].tone || tone;
      detailed = rows[0].detailed ?? detailed;
    }
  } catch (err) {
    console.warn('⚠️ No assistant_settings found for Mara:', err);
  }

  const isTrivialPrompt = !file && /gracias|ok|vale|de nada|perfecto|👌|👍|😊|entendido/i.test(effectivePrompt.trim());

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
          return { role: msg.role === 'user' ? 'user' : 'assistant', content: textContent };
        })
    : [];

  const userMessagesInHistory = processedClientHistory.filter((msg: SummarizeMessage) => msg.role === 'user').length;
  const chatHistoryLength = userMessagesInHistory;

  let finalHistoryForLLM: ChatMessage[] = [];
  if (!isTrivialPrompt && processedClientHistory.length > 0) {
    if (processedClientHistory.length > 2) {
      console.log(`💬 API: Historial de ${processedClientHistory.length} mensajes conversacionales recibido. Resumiendo a "papilla" para Mara...`);
      finalHistoryForLLM = await summarizeChatHistory(processedClientHistory);
      console.log('✅ API: Historial FINAL "papilla" para Mara:', finalHistoryForLLM);
    } else {
      finalHistoryForLLM = processedClientHistory.map(msg => ({
        role: msg.role as Role,
        content: msg.content
      })) as ChatMessage[];
      console.log('✅ API: Historial para Mara enviado sin resumir (muy corto para papilla):', finalHistoryForLLM);
    }
  }

  let systemPrompt = '';
  if (!isTrivialPrompt) {
    systemPrompt = await getSystemPromptWithBrain({
      assistantId: 'mara',
      roleDescription: 'an AI copywriter for ecommerce stores',
      tone: tone as 'friendly' | 'professional' | 'playful' | 'direct',
      detailed,
      userId,
      prompt: effectivePrompt,
      isFirstMessage: chatHistoryLength === 0,
      chatHistoryLength: chatHistoryLength,
      accountStoreKey: 'blue',
    });
  } else {
    systemPrompt = `You are Mara, an AI copywriter for ecommerce stores. Use a warm, friendly and helpful tone.`;
  }

  console.log('📡 systemPrompt generado:\n', systemPrompt);

  let toolCallDetected: ChatCompletionMessageToolCall | null = null;
  let toolOutput: string | null = null;
  let streamedResponse: ReadableStream | null = null; // Para almacenar el stream final

  try {
    // ⭐ PASO 1: Primera llamada al LLM (no-streaming) para detectar si hace una tool_call
    // Le pedimos que no streamee para que nos dé la tool_call completa de una vez.
    const initialResponse = await askMara(effectivePrompt, intent, finalHistoryForLLM, systemPrompt, file, true); 

    // Si la respuesta es un objeto con tool_calls, significa que el LLM decidió invocar una función.
    if (typeof initialResponse === 'object' && 'tool_calls' in initialResponse && initialResponse.tool_calls.length > 0) {
      toolCallDetected = initialResponse.tool_calls[0]; // Asumimos una sola tool_call por ahora

      console.log(`🛠️ Detectada Tool Call del LLM: ${toolCallDetected.function.name} con argumentos: ${toolCallDetected.function.arguments}`);

      // ⭐ PASO 2: Ejecutar la función de la herramienta en el backend
      // Usamos el nuevo endpoint de la API para la ejecución de herramientas
      try {
        const toolExecutionResponse = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/tools/googleCalendar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: userId,
            functionName: toolCallDetected.function.name,
            functionArgs: toolCallDetected.function.arguments, // Los args ya están como string JSON
          }),
        });

        const toolExecutionData = await toolExecutionResponse.json();

        if (toolExecutionData.success) {
          toolOutput = JSON.stringify(toolExecutionData.data);
          console.log("✅ Resultado de la ejecución de la herramienta:", toolOutput);
        } else {
          toolOutput = JSON.stringify({ error: toolExecutionData.error || 'Error desconocido al ejecutar la herramienta.' });
          console.error("❌ Error en la ejecución de la herramienta:", toolExecutionData.error);
        }
      } catch (execError: any) {
        console.error("❌ Error de red o en la API al ejecutar tool:", execError);
        toolOutput = JSON.stringify({ error: `Error de servidor al ejecutar la herramienta: ${execError.message || 'Desconocido'}` });
      }

      // ⭐ PASO 3: Segunda llamada al LLM con el resultado de la herramienta
      // Añadimos la tool_call y la tool_output al historial para que el LLM tenga el contexto completo
      const messagesWithToolOutput: ChatMessage[] = [
        ...finalHistoryForLLM,
        { role: 'user', content: effectivePrompt }, // El prompt original del usuario
        { role: 'assistant', tool_calls: [toolCallDetected], content: null }, // El LLM hizo una tool_call
        {
          role: 'tool',
          tool_call_id: toolCallDetected.id,
          content: toolOutput // El resultado de la ejecución de la herramienta
        }
      ];

      console.log("🔄 Re-llamando al LLM con tool output para la respuesta final...");
      // Ahora pedimos la respuesta en streaming
      streamedResponse = await askMara(
        effectivePrompt,
        intent,
        messagesWithToolOutput, // Pasamos el historial con la tool_call y tool_output
        systemPrompt,
        file,
        false // Aseguramos que esta segunda llamada es streaming (no forceNoStream)
      ) as ReadableStream; // Asertamos el tipo de retorno

    } else {
      // Si la primera llamada no fue una tool_call, el LLM ya nos dio una respuesta de texto
      console.log("💬 El LLM generó una respuesta de texto directa. No se requiere tool_call.");
      streamedResponse = initialResponse as ReadableStream; // Es un stream con la respuesta de texto
    }

    // Devolvemos el stream final al frontend
    return new NextResponse(streamedResponse, {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });

  } catch (err) {
    console.error('❌ Mara API error general en route.ts:', err);
    return NextResponse.json({ error: 'AI request failed' }, { status: 500 });
  }
}