// lib/ai/clients/askCore.ts
import OpenAI from 'openai';
import { Stream } from 'openai/streaming';

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// ⭐ Variable de entorno para la URL base del backend
// Asegúrate de que NEXT_PUBLIC_BASE_URL esté correctamente configurado en tu .env.local
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'; // Fallback seguro

// Definiciones de sobrecarga
export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true;
  tools?: Tool[];
  userId: string;
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
  tools?: Tool[];
  userId: string;
}): Promise<string>;

// Implementación principal
export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false,
  tools,
  userId,
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
  tools?: Tool[];
  userId: string;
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

    // Primera llamada para ver si el LLM quiere usar una herramienta
    const initialNonStreamingCompletion = await openai.chat.completions.create({
      ...baseCompletionParams,
      stream: false, // Siempre false para la primera llamada que detecta la tool_call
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

        // FUNCIÓN AUXILIAR PARA LLAMAR A TUS API ROUTES INTERNAS
        // Ahora construye la URL completa usando BASE_URL
        async function callInternalIntegrationApi(endpoint: string, userId: string, method: string = 'GET', body?: any) {
          const fullUrl = `${BASE_URL}${endpoint}`; // ⭐ CORRECCIÓN: Usa BASE_URL aquí
          console.log(`🚀 Realizando petición a tu API interna: ${fullUrl} para userId: ${userId}`);

          const headers: HeadersInit = {
            'Content-Type': 'application/json',
            'X-User-Id': userId, // Pasa el userId en un header personalizado
          };

          const options: RequestInit = {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
          };

          try {
            const response = await fetch(fullUrl, options);
            if (!response.ok) {
              const errorData = await response.json();
              console.error(`🚨 Error en la API interna ${fullUrl}:`, errorData);
              throw new Error(errorData.message || `Error en la conexión interna con ${endpoint}.`);
            }
            const data = await response.json();
            console.log(`✅ Respuesta de la API interna ${fullUrl}:`, data);
            return data;
          } catch (fetchError: any) {
            console.error(`❌ Fallo en la llamada fetch a ${fullUrl}:`, fetchError);
            throw fetchError;
          }
        }
        // FIN FUNCIÓN AUXILIAR

        try {
          switch (functionName) {
            case "checkNotionConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/notion/checkConnection', userId);
              break;
            case "checkShopifyConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/shopify/checkConnection', userId);
              break;
            case "checkInstagramConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/instagram/checkConnection', userId);
              break;
            case "checkFacebookConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/facebook/checkConnection', userId);
              break;
            case "checkGoogleDriveConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/drive/checkConnection', userId);
              break;
            case "checkGoogleCalendarConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/calendar/checkConnection', userId);
              break;
            case "checkGmailConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/gmail/checkConnection', userId);
              break;
            case "checkLinkedInConnection":
              toolResult = await callInternalIntegrationApi('/api/integrations/linkedin/checkConnection', userId);
              break;

            // <<-- AÑADIR AQUÍ TUS FUNCIONES ESPECÍFICAS DE ACCIÓN -->>
            // Ejemplo para crear producto de Shopify
            /*
            case "createShopifyProduct":
              const { name, price, description } = functionArgs;
              toolResult = await callInternalIntegrationApi('/api/integrations/shopify/createProduct', userId, 'POST', { name, price, description });
              break;
            case "getShopifyOrders":
              const { status } = functionArgs;
              toolResult = await callInternalIntegrationApi('/api/integrations/shopify/getOrders', userId, 'GET', { status });
              break;
            */
            // ... y así sucesivamente para todas las herramientas que definas en availableTools.ts

            default:
              toolResult = { status: "error", message: `Función de herramienta no reconocida: ${functionName}.` };
              break;
          }
          console.log(`Resultado de la función ${functionName}:`, toolResult);

        } catch (apiError: any) {
          console.error(`❌ Error al ejecutar la API para ${functionName}:`, apiError);
          // Si tu API interna devuelve un error, lo capturamos aquí y lo informamos al LLM
          toolResult = { status: "error", message: `Error interno al intentar ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}. Por favor, inténtalo de nuevo o contacta con soporte si el problema persiste.` };
        }

        toolCallResponses.push({
          tool_call_id: toolCall.id,
          role: "tool",
          name: functionName,
          content: JSON.stringify(toolResult),
        });
      }

      // Segunda llamada al LLM con la respuesta de la herramienta
      const secondResponseMessages = [
        ...openaiMessages,
        initialNonStreamingCompletion.choices[0].message, // Mensaje original del LLM con la tool_call
        ...toolCallResponses, // Las respuestas de las herramientas
      ];

      if (stream) {
        const secondCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
          model: model,
          messages: secondResponseMessages as any,
          temperature: 0.7,
          max_tokens: COMPLETION_MAX_TOKENS,
          stream: true,
        });

        const readableStream = new ReadableStream({
          async start(controller) {
            for await (const chunk of secondCompletionStream) {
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
          stream: false,
        });
        const finalContent = secondCompletionNonStream.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta final del LLM después de la herramienta (NO streameada):", finalContent);
        return finalContent;
      }

    } else {
      // Si no hay tool_calls en la primera respuesta, el LLM responde directamente
      if (stream) {
        const finalStreamingCompletionStream: Stream<OpenAI.Chat.Completions.ChatCompletionChunk> = await openai.chat.completions.create({
          ...baseCompletionParams,
          stream: true,
        });

        const readableStream = new ReadableStream({
          async start(controller) {
            for await (const chunk of finalStreamingCompletionStream) {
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
    if (stream) {
      return new ReadableStream({
        start(controller) {
          controller.enqueue(`Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`);
          controller.close();
        },
      });
    } else {
      return `Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`;
    }
  }
}