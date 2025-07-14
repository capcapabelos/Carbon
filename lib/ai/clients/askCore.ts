// lib/ai/clients/askCore.ts (VERSIÓN COMPLETA Y FINAL - CORRECCIÓN DE TIPADO PARA STREAMING)
import OpenAI from 'openai';

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools'; 

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true;
  tools?: Tool[];
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
  tools?: Tool[];
}): Promise<string>;

export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false,
  tools,
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
  tools?: Tool[];
}) {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    const openaiMessages = messages.map(msg => {
      const content = Array.isArray(msg.content)
        ? msg.content
        : [{ type: 'text', text: msg.content }];

      return {
        role: msg.role,
        content: content,
      };
    });

    const baseCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
      model: model,
      messages: openaiMessages as any,
      temperature: 0.7,
      max_tokens: COMPLETION_MAX_TOKENS,
      ...(tools && tools.length > 0 && {
        tools: tools,
        tool_choice: "auto",
      }),
    };

    const initialNonStreamingCompletion = await openai.chat.completions.create({
      ...baseCompletionParams,
      stream: false,
    });

    const toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;

    if (toolCalls && toolCalls.length > 0) {
      console.log("⚙️ El modelo sugiere llamar a herramientas:", toolCalls);
      
      const toolCallResponses = [];
      for (const toolCall of toolCalls) {
        const functionName = toolCall.function.name;
        const functionArgs = toolCall.function.arguments ? JSON.parse(toolCall.function.arguments) : {};

        console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);

        let toolResult: any;
        try {
          switch (functionName) {
            case "checkNotionConnection":
              toolResult = { status: "success", message: "Conexión simulada con Notion activa. ¡Listo para interactuar!" };
              break;
            case "checkShopifyConnection":
              toolResult = { status: "success", message: "Conexión simulada con Shopify activa. ¡Listo para ayudarte con tu tienda!" };
              break;
            case "checkInstagramConnection":
              toolResult = { status: "success", message: "Conexión simulada con Instagram activa. ¡Listo para explorar tu presencia!" };
              break;
            case "checkFacebookConnection":
              toolResult = { status: "success", message: "Conexión simulada con Facebook activa. ¡Listo para gestionar páginas o anuncios!" };
              break;
            case "checkGoogleDriveConnection":
              toolResult = { status: "success", message: "Conexión simulada con Google Drive activa. ¡Listo para organizar tus archivos!" };
              break;
            case "checkGoogleCalendarConnection":
              toolResult = { status: "success", message: "Conexión simulada con Google Calendar activa. ¡Listo para planificar tus eventos!" };
              break;
            case "checkGmailConnection":
              toolResult = { status: "success", message: "Conexión simulada con Gmail activa. ¡Listo para ayudarte con tu correo!" };
              break;
            case "checkLinkedInConnection":
              toolResult = { status: "success", message: "Conexión simulada con LinkedIn activa. ¡Listo para explorar tu red profesional!" };
              break;
            default:
              toolResult = { status: "error", message: `Función de herramienta no reconocida: ${functionName}.` };
              break;
          }
          console.log(`Resultado simulado de la función ${functionName}:`, toolResult);

        } catch (apiError: any) {
          console.error(`❌ Error al ejecutar la API para ${functionName}:`, apiError);
          toolResult = { status: "error", message: `Error interno al intentar ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}` };
        }

        toolCallResponses.push({
          tool_call_id: toolCall.id,
          role: "tool",
          name: functionName,
          content: JSON.stringify(toolResult),
        });
      }

      const secondResponseMessages = [
        ...openaiMessages,
        initialNonStreamingCompletion.choices[0].message,
        ...toolCallResponses,
      ];

      // ⭐⭐⭐ CORRECCIÓN QUIRÚRGICA: Declaración condicional para el tipo de 'secondCompletion' ⭐⭐⭐
      if (stream) {
        const secondCompletionStream: OpenAI.Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
          model: model,
          messages: secondResponseMessages as any,
          temperature: 0.7,
          max_tokens: COMPLETION_MAX_TOKENS,
          stream: true, // Literal 'true'
        });

        const readableStream = new ReadableStream({
          async start(controller) {
            for await (const chunk of secondCompletionStream) { // Usamos la variable tipada como stream
              const content = chunk.choices[0]?.delta?.content || '';
              if (content) {
                controller.enqueue(content);
              }
            }
            controller.close();
          },
        });
        return readableStream;
      } else {
        const secondCompletionNonStream: OpenAI.Chat.Completions.ChatCompletion = await openai.chat.completions.create({
          model: model,
          messages: secondResponseMessages as any,
          temperature: 0.7,
          max_tokens: COMPLETION_MAX_TOKENS,
          stream: false, // Literal 'false'
        });
        const finalContent = secondCompletionNonStream.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta final del LLM después de la herramienta (NO streameada):", finalContent);
        return finalContent;
      }

    } else {
      // ⭐⭐⭐ CORRECCIÓN QUIRÚRGICA: Declaración condicional para el tipo de 'finalStreamingCompletion' ⭐⭐⭐
      if (stream) {
        const finalStreamingCompletionStream: OpenAI.Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
          ...baseCompletionParams,
          stream: true, // Literal 'true'
        });

        const readableStream = new ReadableStream({
          async start(controller) {
            for await (const chunk of finalStreamingCompletionStream) { // Usamos la variable tipada como stream
              const content = chunk.choices[0]?.delta?.content || '';
              if (content) {
                controller.enqueue(content);
              }
            }
            controller.close();
          },
        });
        return readableStream;

      } else {
        const content = initialNonStreamingCompletion.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta normal del LLM (NO streameada):", content);
        return content;
      }
    }
  } catch (err: any) {
    console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
    return new ReadableStream({
      start(controller) {
        controller.enqueue(`Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`);
        controller.close();
      },
    });
  }
}